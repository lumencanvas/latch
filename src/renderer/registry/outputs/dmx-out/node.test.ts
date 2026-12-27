import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/** DMX Out on a fake Web Serial port: what is opened, written, and when. */
const h = vi.hoisted(() => ({ awake: 0, released: 0 }))
const kiosk = vi.hoisted(() => ({ on: false }))
vi.mock('@/services/kiosk', () => ({ isKioskRunning: () => kiosk.on }))
vi.mock('@/services/engineAwake', () => ({
  holdEngineAwake: async () => {
    h.awake++
    return () => { h.released++ }
  },
}))

import spec from '@latch/engine-ts/nodes/outputs/dmx-out'
import { chosen, type Port } from './interface'
import { frameFor, universeFrom, parseLayout, layoutWidth, writeFixture, CHANNELS } from './dmx'
import { __setFlowsForTest } from '@/services/flowOfNode'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'
import fixture from '@latch/engine-ts/nodes/outputs/dmx-fixture'

// Its ports, kiosk mode and engine are mocks of its own, not the scripted network: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

/**
 * A Web Serial port as the spec has it: a write resolves once queued; closing the writer waits until
 * what's queued has gone; closing the port (or aborting) throws away what is still queued.
 */
interface FakePort {
  opened: unknown[]
  writes: Uint8Array[]
  /** Frames still queued when the port closed or the writer aborted: they never reached the wire. */
  lost: Uint8Array[]
  signals: unknown[]
  closed: number
  aborted: number
  /** Writes fail (unplugged). */
  fail: boolean
  /** Writes never finish (a stuck interface). */
  stall: boolean
  /** Opening fails (this port object is gone). */
  failOpen: boolean
  /** Opening waits for this. */
  gate: Promise<void> | null
  isOpen: boolean
  opening: boolean
  open(o: unknown): Promise<void>
  close(): Promise<void>
  getInfo(): { usbVendorId: number; usbProductId: number }
  setSignals(s: unknown): Promise<void>
  writable: { getWriter(): { write(c: Uint8Array): Promise<void>; close(): Promise<void>; abort(): Promise<void>; releaseLock(): void } } | null
}
function fakePort(): FakePort {
  let queued: Uint8Array[] = []
  const p: FakePort = {
    opened: [], writes: [], lost: [], signals: [], closed: 0, aborted: 0, fail: false, stall: false, failOpen: false, gate: null, isOpen: false, opening: false,
    async open(o) {
      if (p.opening) throw new Error('A call to open() is already in progress.')
      if (p.isOpen) throw new Error('The port is already open.')
      p.opening = true
      try {
        if (p.gate) await p.gate
        if (p.failOpen) throw new Error('Failed to open serial port.')
        p.opened.push(o)
        p.isOpen = true
        p.writable = {
          getWriter: () => ({
            write: (c) => {
              if (p.fail) return Promise.reject(new Error('device lost'))
              p.writes.push(c)
              if (p.stall) return new Promise<void>(() => {})
              queued = [c] // the frame before has gone by now
              return Promise.resolve()
            },
            close: async () => { queued = [] },
            abort: async () => { p.aborted++; p.lost.push(...queued); queued = [] },
            releaseLock() {},
          }),
        }
      } finally {
        p.opening = false
      }
    },
    async close() { p.lost.push(...queued); queued = []; p.closed++; p.isOpen = false; p.writable = null },
    getInfo: () => ({ usbVendorId: 0x0403, usbProductId: 0x6001 }),
    async setSignals(s) { p.signals.push(s) },
    writable: null,
  }
  return p
}

const flows = { activeFlowId: 'A', flows: [{ id: 'A', nodes: [{ id: 'dmx' }, { id: 'other' }] }] }
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) }
let now = 0
const frame = async (inputs: Record<string, unknown>, controls: Record<string, unknown> = {}, nodeId = 'dmx') => {
  const out = await runNode(spec, { nodeId, inputs, controls })
  await flush()
  return out
}
/** The key resourceKey gives node `id` in flow A (the same token the node will ask for). */
async function keyOf(id: string) {
  const { resourceKey } = await import('@/services/flowOfNode')
  return resourceKey(id)!
}

beforeEach(() => {
  resetNodeState()
  __setFlowsForTest(flows)
  h.awake = 0
  h.released = 0
  kiosk.on = false
  chosen.clear()
  now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  Object.defineProperty(navigator, 'serial', { value: { requestPort: vi.fn(), getPorts: async () => [] }, configurable: true })
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('DMX Out', () => {
  it('asks for the interface until one is chosen', async () => {
    const out = await frame({ channels: [255] })
    expect(out.get('connected')).toBe(false)
    expect(out.get('error')).toMatch(/Choose the interface/)
  })

  it('opens the chosen interface at 250,000 baud 8N2 and sends ENTTEC Pro frames with the channels from Start address', async () => {
    const port = fakePort()
    ;(navigator as unknown as { serial: { requestPort: ReturnType<typeof vi.fn> } }).serial.requestPort.mockResolvedValue(port)
    expect(await spec.actions!.choose('dmx', {})).toMatch(/USB 0403:6001/)
    await frame({ channels: [255, 128] }, { address: 3 }) // opens
    let out = await frame({ channels: [255, 128] }, { address: 3 }) // first frame
    expect(port.opened).toEqual([{ baudRate: 250000, dataBits: 8, stopBits: 2, parity: 'none' }])
    expect(out.get('connected')).toBe(true)
    expect(h.awake).toBe(1) // keeps the engine running when the tab is hidden
    const f = port.writes[0]
    expect(f.length).toBe(518)
    expect([...f.slice(0, 5)]).toEqual([0x7e, 6, 0x01, 0x02, 0]) // length 513 = start code + 512
    expect([...f.slice(5, 9)]).toEqual([0, 0, 255, 128]) // channels 3 and 4
    expect(f[517]).toBe(0xe7)

    await frame({ channels: [255, 128] }, { address: 3 }) // same instant: not again
    expect(port.writes).toHaveLength(1)
    now += 25 // 40 fps
    out = await frame({ channels: [255, 128] }, { address: 3 })
    expect(port.writes).toHaveLength(2) // resent although nothing changed
    expect((out.get('universe') as number[]).slice(0, 4)).toEqual([0, 0, 255, 128])
  })

  it('Open DMX makes a break before each frame; DMXKing port B uses label 101', async () => {
    const port = fakePort()
    chosen.set(await keyOf('dmx'), port as unknown as Port)
    await frame({ channels: [10] }, { interface: 'open-dmx' })
    await frame({ channels: [10] }, { interface: 'open-dmx' })
    expect(port.signals).toEqual([{ break: true }, { break: false }])
    expect([...port.writes[0].slice(0, 2)]).toEqual([0, 10])
    expect(port.writes[0].length).toBe(513)
    now += 100
    await frame({ channels: [10] }, { interface: 'dmxking-b' })
    expect(port.writes[1][1]).toBe(101)
  })

  it('Stop sends a blackout and closes; with Blackout on Stop off it only closes', async () => {
    for (const blackoutOnStop of [true, false]) {
      resetNodeState()
      const port = fakePort()
      chosen.set(await keyOf('dmx'), port as unknown as Port)
      await frame({ channels: [200, 200] }, { blackoutOnStop })
      await frame({ channels: [200, 200] }, { blackoutOnStop })
      expect(port.writes).toHaveLength(1)
      resetNodeState() // Stop
      await flush()
      expect(port.closed, String(blackoutOnStop)).toBe(1)
      expect(port.writes.length, String(blackoutOnStop)).toBe(blackoutOnStop ? 2 : 1)
      if (blackoutOnStop) expect(port.writes[1].slice(5, 517).every((b) => b === 0)).toBe(true)
    }
    expect(h.released).toBe(2)
  })

  it('Play again reopens the same interface without asking', async () => {
    const port = fakePort()
    chosen.set(await keyOf('dmx'), port as unknown as Port)
    await frame({ channels: [1] })
    resetNodeState()
    await flush()
    await frame({ channels: [1] })
    expect(port.opened).toHaveLength(2)
    expect((navigator as unknown as { serial: { requestPort: ReturnType<typeof vi.fn> } }).serial.requestPort).not.toHaveBeenCalled()
  })

  it('an interface pulled out says so, and is tried again after two seconds', async () => {
    const port = fakePort()
    chosen.set(await keyOf('dmx'), port as unknown as Port)
    await frame({ channels: [1] })
    await frame({ channels: [1] })
    port.fail = true
    now += 25
    await frame({ channels: [1] })
    let out = await frame({ channels: [1] })
    expect(out.get('connected')).toBe(false)
    expect(out.get('error')).toMatch(/stopped: device lost/)
    expect(port.closed).toBe(1)
    port.fail = false
    now += 1000
    await frame({ channels: [1] })
    expect(port.opened).toHaveLength(1) // not yet
    now += 1500
    await frame({ channels: [1] })
    out = await frame({ channels: [1] })
    expect(port.opened).toHaveLength(2)
    expect(out.get('connected')).toBe(true)
  })

  it("Stop's blackout has gone out before the port closes (closing alone throws away what's still queued)", async () => {
    const port = fakePort()
    chosen.set(await keyOf('dmx'), port as unknown as Port)
    await frame({ channels: [200, 200] })
    await frame({ channels: [200, 200] })
    resetNodeState() // Stop
    await flush()
    expect(port.closed).toBe(1)
    expect(port.lost).toEqual([])
    expect(port.writes.at(-1)!.slice(5, 517).every((b) => b === 0)).toBe(true)
  })

  it('sends the rate asked for on a 60 Hz screen (40, not every second tick); Open DMX at most 30', async () => {
    const port = fakePort()
    chosen.set(await keyOf('dmx'), port as unknown as Port)
    await frame({ channels: [1] }) // opens
    for (let i = 0; i < 60; i++) {
      now += 1000 / 60
      await frame({ channels: [1] })
    }
    expect(port.writes.length).toBeGreaterThanOrEqual(39)
    expect(port.writes.length).toBeLessThanOrEqual(41)
    port.writes.length = 0
    for (let i = 0; i < 120; i++) {
      now += 1000 / 120 // a 120 Hz screen, Open DMX asked for 44
      await frame({ channels: [1] }, { interface: 'open-dmx', rate: 44 })
    }
    expect(port.writes.length).toBeLessThanOrEqual(31) // a frame takes ~23 ms on the wire
  })

  it("Open DMX's break doesn't wait for a timer (a hidden page runs those about once a second)", async () => {
    const real = globalThis.setTimeout
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => (ms ? 0 : real(fn, 0))) as unknown as typeof setTimeout)
    const port = fakePort()
    chosen.set(await keyOf('dmx'), port as unknown as Port)
    await frame({ channels: [10] }, { interface: 'open-dmx' })
    await frame({ channels: [10] }, { interface: 'open-dmx' })
    expect(port.signals).toEqual([{ break: true }, { break: false }])
    expect(port.writes).toHaveLength(1)
  })

  it('a stuck interface is let go: Stop gives up after a second and closes it, so Play can open it again', async () => {
    const real = globalThis.setTimeout
    const held: Array<() => void> = []
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => (ms ? (held.push(fn), 0) : real(fn, 0))) as unknown as typeof setTimeout)
    const aSecondPasses = async () => { held.splice(0).forEach((f) => f()); await flush() }
    const port = fakePort()
    chosen.set(await keyOf('dmx'), port as unknown as Port)
    await frame({ channels: [1] })
    await frame({ channels: [1] })
    port.stall = true
    now += 25
    await frame({ channels: [1] }) // never finishes
    resetNodeState() // Stop: the blackout waits behind it
    await flush()
    expect(port.closed).toBe(0)
    await aSecondPasses()
    expect(port.aborted).toBe(1)
    expect(port.closed).toBe(1)
    port.stall = false
    await frame({ channels: [1] })
    const out = await frame({ channels: [1] })
    expect(port.opened).toHaveLength(2)
    expect(out.get('connected')).toBe(true)
  })

  it('an interface unplugged and plugged back in is found again (a new port object); two identical ones are not guessed', async () => {
    const serial = (navigator as unknown as { serial: { getPorts: () => Promise<unknown[]> } }).serial
    const a = fakePort()
    a.failOpen = true
    const b = fakePort()
    const c = fakePort()
    chosen.set(await keyOf('dmx'), a as unknown as Port)
    serial.getPorts = async () => [a, b, c] // b and c look the same: which one was it?
    await frame({ channels: [1] })
    let out = await frame({ channels: [1] })
    expect(out.get('error')).toMatch(/Couldn't open the interface/)
    serial.getPorts = async () => [a, b]
    now += 2100
    await frame({ channels: [1] }) // a again (b and c were ambiguous); fails, and now b is the one
    now += 2100
    await frame({ channels: [1] })
    out = await frame({ channels: [1] })
    expect(c.opened).toHaveLength(0)
    expect(b.opened).toHaveLength(1)
    expect(out.get('connected')).toBe(true)
  })

  it('Stop and Play while it is still opening: the second open waits for the first (no "already in progress")', async () => {
    const port = fakePort()
    let go: () => void = () => {}
    port.gate = new Promise<void>((r) => { go = r })
    chosen.set(await keyOf('dmx'), port as unknown as Port)
    await frame({ channels: [1] }) // opening…
    resetNodeState() // Stop
    await flush()
    await frame({ channels: [1] }) // Play
    go()
    await flush()
    const out = await frame({ channels: [1] })
    expect(out.get('error')).toBeNull()
    expect(out.get('connected')).toBe(true)
    expect(port.opened).toHaveLength(2)
    expect(port.closed).toBe(1)
  })

  it('in kiosk mode it reopens its remembered interface after a restart without a click; never outside it', async () => {
    const serial = (navigator as unknown as { serial: { getPorts: () => Promise<unknown[]> } }).serial
    const arduino = Object.assign(fakePort(), { getInfo: () => ({ usbVendorId: 0x2341, usbProductId: 0x0043 }) })
    const dmx = fakePort() // 0403:6001
    serial.getPorts = async () => [arduino, dmx]
    await frame({ channels: [1] }, { usb: '0403:6001' })
    let out = await frame({ channels: [1] }, { usb: '0403:6001' })
    expect(out.get('error')).toMatch(/Choose the interface/) // not in kiosk mode: a click is needed
    expect(dmx.opened).toHaveLength(0)
    kiosk.on = true
    now += 3000
    await frame({ channels: [1] }, { usb: '0403:6001' }) // finds it
    await frame({ channels: [1] }, { usb: '0403:6001' }) // opens it
    out = await frame({ channels: [1] }, { usb: '0403:6001' })
    expect(dmx.opened).toHaveLength(1)
    expect(arduino.opened).toHaveLength(0)
    expect(out.get('connected')).toBe(true)
  })

  it("in kiosk mode it doesn't guess: never without a saved interface, never one already open", async () => {
    const serial = (navigator as unknown as { serial: { getPorts: () => Promise<unknown[]> } }).serial
    const a = fakePort()
    serial.getPorts = async () => [a]
    kiosk.on = true
    await frame({ channels: [1] }) // nothing saved: even the only allowed port isn't taken
    await frame({ channels: [1] })
    expect(a.opened).toHaveLength(0)
    await a.open({ baudRate: 9600 }) // some other node has it open
    now += 3000
    await frame({ channels: [1] }, { usb: '0403:6001' })
    await frame({ channels: [1] }, { usb: '0403:6001' })
    const out = await frame({ channels: [1] }, { usb: '0403:6001' })
    expect(out.get('error')).toMatch(/Choose the interface/) // not taken (and failing to open)
    expect(a.opened).toHaveLength(1)
  })

  it("another node (or the same node id in another flow) doesn't get this node's interface", async () => {
    const port = fakePort()
    chosen.set(await keyOf('dmx'), port as unknown as Port)
    const out = await frame({ channels: [1] }, {}, 'other')
    expect(out.get('error')).toMatch(/Choose the interface/)
    expect(port.opened).toHaveLength(0)
  })

  it('Blackout zeros every channel; Levels 0–1 scales', async () => {
    expect([...universeFrom([0.5, 1, 2, -1], 1, true).slice(0, 4)]).toEqual([128, 255, 255, 0])
    expect([...universeFrom([300, 'x', null, 7], 511, false).slice(509)]).toEqual([0, 255, 0]) // past 512 dropped
    const port = fakePort()
    chosen.set(await keyOf('dmx'), port as unknown as Port)
    await frame({ channels: [255], blackout: true })
    await frame({ channels: [255], blackout: true })
    expect(port.writes[0][5]).toBe(0)
  })

  it('frames: a Pro frame is 518 bytes, an Open DMX one 513', () => {
    const u = new Uint8Array(CHANNELS)
    u[511] = 9
    expect(frameFor('enttec-pro', u)[516]).toBe(9)
    expect(frameFor('dmxking-a', u)[1]).toBe(100)
    expect(frameFor('open-dmx', u)[512]).toBe(9)
  })
})

describe('DMX Fixture', () => {
  it('reads layouts as written in manuals', () => {
    expect(parseLayout('d R g b, w - 0 P t x')).toEqual(['d', 'r', 'g', 'b', 'w', '-', 0, 'P', 't'])
    expect(layoutWidth(parseLayout('P T d'))).toBe(5)
  })

  it('writes colour and dimmer; with no dimmer channel the dimmer scales the colour', () => {
    const u = new Uint8Array(CHANNELS)
    writeFixture(u, 1, parseLayout('r g b'), { rgb: [1, 0.5, 0], dimmer: 0.5, white: 0, strobe: 0, pan: 0, tilt: 0 })
    expect([...u.slice(0, 3)]).toEqual([128, 64, 0])
    writeFixture(u, 10, parseLayout('d r g b 42'), { rgb: [1, 0.5, 0], dimmer: 0.5, white: 0, strobe: 0, pan: 0, tilt: 0 })
    expect([...u.slice(9, 14)]).toEqual([128, 255, 128, 0, 42])
    writeFixture(u, 20, parseLayout('P t'), { rgb: [0, 0, 0], dimmer: 1, white: 0, strobe: 0, pan: 0.5, tilt: 1 })
    expect([...u.slice(19, 22)]).toEqual([128, 0, 255]) // 32768 = 0x80 0x00
  })

  it('a row of fixtures with a colour each, chained into the universe before it', async () => {
    const first = await runNode(fixture, { controls: { layout: 'd', address: 1 }, inputs: { dimmer: 1 } })
    expect(first.get('next')).toBe(2)
    const out = await runNode(fixture, {
      controls: { layout: 'r g b', address: 2, count: 3 },
      inputs: { universe: first.get('universe'), colors: ['#ff0000', [0, 0, 1]] },
    })
    expect((out.get('universe') as number[]).slice(0, 10)).toEqual([255, 255, 0, 0, 0, 0, 255, 255, 0, 0])
    expect(out.get('next')).toBe(11)
  })
})
