/** Neosensory Buzz against a stand-in adapter (the protocol has its own tests). */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  made: [] as Array<{
    config: Record<string, unknown>
    status: string
    batteryPct: number | null
    buttons: number
    frames: Array<[number[], number, number]>
    leds: string[]
    connects: number
    stopped: boolean
    disposed: boolean
  }>,
  failConnect: null as Error | null,
  failVibrate: null as Error | null,
}))
vi.mock('@latch/engine-ts/services/connections/adapters/NeosensoryBuzzAdapter', () => ({
  NeosensoryBuzzAdapter: class {
    status = 'idle'
    batteryPct: number | null = null
    buttons = 0
    frames: Array<[number[], number, number]> = []
    leds: string[] = []
    connects = 0
    stopped = false
    disposed = false
    constructor(
      _id: string,
      public config: Record<string, unknown>
    ) {
      h.made.push(this)
    }
    canConnect() {
      return ['idle', 'disconnected', 'error'].includes(this.status) // as ConnectionStateMachine
    }
    async connect() {
      this.connects++
      this.status = 'connecting'
      await Promise.resolve()
      if (h.failConnect) {
        this.status = 'error'
        throw h.failConnect
      }
      this.status = 'connected'
    }
    takeButtonEvents() {
      const n = this.buttons
      this.buttons = 0
      return n
    }
    async vibrate(frame: number[], lo: number, hi: number) {
      if (h.failVibrate) throw h.failVibrate
      this.frames.push([[...frame], lo, hi])
    }
    async setLed(hex: string) {
      this.leds.push(hex)
    }
    async stopMotors() {
      this.stopped = true
    }
    dispose() {
      this.disposed = true
    }
  },
}))

import spec from '@latch/engine-ts/nodes/connectivity/neosensory-buzz'
import { press } from '@/engine/nodePresses'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its adapter is a mock of its own, not the scripted network: the stories in node.vectors.ts
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

let now = 1_000_000
const PAIRED = { deviceId: 'buzz-1' }
/** One frame, `ms` after the last. */
const frame = (
  inputs: Record<string, unknown> = {},
  controls: Record<string, unknown> = PAIRED,
  ms = 40
) => {
  now += ms
  return runNode(spec, { nodeId: 'bz', inputs, controls })
}
const band = () => h.made.at(-1)!
/** Pair, and run until the band is connected. */
const connected = async (controls: Record<string, unknown> = PAIRED) => {
  await frame({}, controls)
  return frame({}, controls)
}

beforeEach(() => {
  resetNodeState()
  h.made.length = 0
  h.failConnect = null
  h.failVibrate = null
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  Object.defineProperty(navigator, 'bluetooth', { value: {}, configurable: true })
})
afterEach(() => {
  delete (navigator as { bluetooth?: unknown }).bluetooth
  vi.restoreAllMocks()
})

describe('neosensory-buzz (Neosensory Buzz)', () => {
  it('says where it cannot work, and asks to be paired', async () => {
    delete (navigator as { bluetooth?: unknown }).bluetooth
    expect((await frame()).get('status')).toBe('unsupported')
    Object.defineProperty(navigator, 'bluetooth', { value: {}, configurable: true })
    const out = await frame({}, {})
    expect([out.get('status'), out.get('connected')]).toEqual(['no device', false])
    expect(out.get('error')).toContain('Pair device')
    expect(h.made).toHaveLength(0)
  })

  it('connects to the paired band, then streams the motors scaled by Intensity into Min–Max', async () => {
    const first = await frame()
    expect(band().config).toMatchObject({
      deviceId: 'buzz-1',
      closedLoop: false,
      autoReconnect: false,
    })
    expect(first.get('connected')).toBe(false)
    band().batteryPct = 80
    const out = await frame(
      { motor1: 2, motor2: 0.5, motor3: 1, motor4: -1, intensity: 0.5 },
      { ...PAIRED, minIntensity: 0.2, maxIntensity: 0.8 }
    )
    expect([out.get('connected'), out.get('battery'), out.get('status')]).toEqual([
      true,
      80,
      'connected',
    ])
    expect(band().frames.at(-1)).toEqual([[0.5, 0.25, 0.5, 0], 51, 204])
  })

  it('a Motors list wins over the four inputs', async () => {
    await connected()
    await frame({ motors: [0, 1, '0.5'], motor1: 1 })
    expect(band().frames.at(-1)![0]).toEqual([0, 1, 0.5, 0])
  })

  it('sends at most about 30 frames a second', async () => {
    await connected()
    const before = band().frames.length
    for (let f = 0; f < 20; f++) await frame({ motor1: f / 20 }, PAIRED, 10) // 200 ms at 100 fps
    expect(band().frames.length - before).toBeLessThanOrEqual(7) // 200 / 32
    expect(band().frames.length - before).toBeGreaterThanOrEqual(4)
  })

  it('Pulse taps every motor at full for a moment, once per press, even at Intensity 0', async () => {
    await connected()
    await frame({ pulse: 1, intensity: 0 })
    expect(band().frames.at(-1)![0]).toEqual([1, 1, 1, 1])
    await frame({ pulse: 1, intensity: 0 }, PAIRED, 100)
    await frame({ pulse: 1, intensity: 0 }, PAIRED, 100) // held past the tap: it ends
    expect(band().frames.at(-1)![0]).toEqual([0, 0, 0, 0])
    press('bz', 'test') // the panel's Test button
    await frame({ motor1: 0.2 })
    expect(band().frames.at(-1)![0]).toEqual([1, 1, 1, 1])
  })

  it('a Pulse held while unpaired does not fire once it connects', async () => {
    await frame({ pulse: 1 }, {})
    await frame({ pulse: 1 })
    await frame({ pulse: 1 })
    expect(band().frames.every(([f]) => f[0] === 0)).toBe(true)
    await frame({ pulse: 0 })
    await frame({ pulse: 1 }, {}) // pressed as it is unpaired, and held while it pairs again
    await frame({ pulse: 1 })
    await frame({ pulse: 1 })
    expect(band().frames.every(([f]) => f[0] === 0)).toBe(true)
  })

  it('shows nothing moving and sends nothing until connected', async () => {
    const out = await frame({ motor1: 1 })
    expect(out.get('_motors')).toEqual([0, 0, 0, 0])
    expect(band().frames).toHaveLength(0)
  })

  it('retries a failed connect every two seconds, and clears the error once connected', async () => {
    h.failConnect = new Error('Buzz not paired')
    await frame()
    let out = await frame()
    expect([out.get('connected'), out.get('error')]).toEqual([false, 'Buzz not paired'])
    for (let f = 0; f < 10; f++) await frame() // 400 ms
    expect(band().connects).toBe(1)
    h.failConnect = null
    await frame({}, PAIRED, 2000)
    out = await frame()
    expect(band().connects).toBe(2)
    expect([out.get('connected'), out.get('error')]).toEqual([true, null])
  })

  it('a failed send says so, until a send gets through', async () => {
    await connected()
    h.failVibrate = new Error('GATT write failed')
    await frame({ motor1: 0.3 })
    expect((await frame({ motor1: 0.4 })).get('error')).toBe('GATT write failed')
    h.failVibrate = null
    await frame({ motor1: 0.5 })
    expect((await frame({ motor1: 0.6 })).get('error')).toBe(null)
  })

  it('sets the LED when its colour changes, and reports button presses', async () => {
    await connected()
    await frame({ led: '#ff0000' })
    await frame({ led: '#ff0000' })
    await frame({ led: '#00ff00' })
    expect(band().leds).toEqual(['#ff0000', '#00ff00'])
    band().buttons = 2
    expect((await frame()).get('button')).toBe(true)
    expect((await frame()).get('button')).toBe(false)
  })

  it('another band or Closed-loop LRA makes a new adapter; unpairing lets go', async () => {
    await connected()
    await frame({}, { ...PAIRED, closedLoop: true })
    expect(h.made[0].disposed).toBe(true)
    expect(h.made[1].config.closedLoop).toBe(true)
    await frame({}, { deviceId: 'buzz-2', closedLoop: true })
    expect(h.made[2].config.deviceId).toBe('buzz-2')
    await frame({}, {})
    expect([h.made[2].stopped, h.made[2].disposed]).toEqual([true, true])
  })

  it('on Stop stops the motors and lets go', async () => {
    await connected()
    resetNodeState()
    expect([band().stopped, band().disposed]).toEqual([true, true])
  })
})
