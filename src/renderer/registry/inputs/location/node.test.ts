import { describe, it, expect, beforeEach, vi } from 'vitest'
import spec from '@latch/engine-ts/nodes/inputs/location'
import clock from '@latch/engine-ts/nodes/inputs/clock'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

type Ok = (p: { coords: Partial<GeolocationCoordinates> }) => void
type Fail = (e: { code: number }) => void
let watchers: Array<{ ok: Ok; fail: Fail; opts: PositionOptions }>
let clearWatch: ReturnType<typeof vi.fn>

beforeEach(() => {
  resetNodeState()
  watchers = []
  clearWatch = vi.fn()
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      watchPosition: (ok: Ok, fail: Fail, opts: PositionOptions) => watchers.push({ ok, fail, opts }) - 1,
      clearWatch,
    },
  })
})

const fix = (i: number, lat: number, lon: number, accuracy = 50) =>
  watchers[i].ok({ coords: { latitude: lat, longitude: lon, accuracy, altitude: null, speed: null } })

describe('location (Location)', () => {
  it('waits, then reports each position once with Updated', async () => {
    const [waiting] = await runFrames(spec, [{}], 'l1')
    expect(waiting.get('status')).toBe('waiting for a position')
    fix(0, 33.45, -112.07)
    const [a, b] = await runFrames(spec, [{}, {}], 'l1')
    expect([a.get('latitude'), a.get('longitude'), a.get('accuracy'), a.get('altitude')]).toEqual([33.45, -112.07, 50, -1])
    expect([a.get('updated'), b.get('updated')]).toEqual([1, 0])
    expect(a.get('status')).toBe('located')
    expect(watchers).toHaveLength(1) // one watch, not one per frame
  })

  it('says why when location is refused', async () => {
    await runFrames(spec, [{}], 'l2')
    watchers[0].fail({ code: 1 })
    const [out] = await runFrames(spec, [{}], 'l2')
    expect(out.get('status')).toMatch(/not allowed/)
  })

  it('restarts the watch when Precise changes, and clears it on Stop', async () => {
    await runFrames(spec, [{}], 'l3')
    fix(0, 1, 2)
    const [out] = await runFrames(spec, [{ controls: { precise: true } }], 'l3')
    expect(clearWatch).toHaveBeenCalledWith(0)
    expect(watchers[1].opts.enableHighAccuracy).toBe(true)
    expect(out.get('latitude')).toBe(1) // keeps the last fix while the new watch starts
    resetNodeState()
    expect(clearWatch).toHaveBeenCalledWith(1)
  })

  it('feeds Clock\'s sun times through its new inputs', async () => {
    const [out] = await runFrames(clock, [{ controls: { sun: true }, inputs: { latitude: 51.5, longitude: -0.13 } }], 'c-loc')
    expect(out.get('sunrise') as number).toBeGreaterThanOrEqual(0)
    expect(spec.requires).toEqual(['geolocation'])
  })
})
