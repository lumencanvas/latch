import { describe, it, expect, beforeEach, vi } from 'vitest'
import spec from '@latch/engine-ts/nodes/inputs/device-motion'
import { resetMotion } from '@/services/input/motion'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

const fire = (type: string, props: Record<string, unknown>) => window.dispatchEvent(Object.assign(new Event(type), props))

beforeEach(() => {
  resetNodeState()
  resetMotion()
  vi.unstubAllGlobals()
})

describe('device-motion (Phone Motion)', () => {
  it('reads orientation and motion events while the node runs', async () => {
    await runFrames(spec, [{}], 'm1')
    fire('deviceorientation', { alpha: 90, beta: 30, gamma: -10 })
    fire('devicemotion', { acceleration: { x: 1, y: 2, z: 3 }, rotationRate: { alpha: 5, beta: 6, gamma: 7 } })
    const [out] = await runFrames(spec, [{}], 'm1')
    expect([out.get('tiltX'), out.get('tiltY'), out.get('heading')]).toEqual([-10, 30, 270])
    expect([out.get('accelX'), out.get('accelY'), out.get('accelZ')]).toEqual([1, 2, 3])
    expect(out.get('rotationRate')).toEqual([5, 6, 7])
    expect(out.get('status')).toBe('listening')
  })

  it('fires Shake once for a hard shake, then waits', async () => {
    await runFrames(spec, [{}], 'm2')
    fire('devicemotion', { acceleration: { x: 20, y: 0, z: 0 } })
    const [a, b] = await runFrames(spec, [{}, {}], 'm2')
    expect(a.get('shake')).toBe(1)
    expect(b.get('shake')).toBe(0)
    // The reading stays in state, but without a new one there is no new shake, however long it waits.
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1000)
    const [c] = await runFrames(spec, [{}], 'm2')
    expect(c.get('shake')).toBe(0)
    vi.restoreAllMocks()
  })

  it('fires Shake in the first 400 ms of the page too', async () => {
    // performance.now() counts from the page's start: a shake that soon is still the first one.
    vi.spyOn(performance, 'now').mockReturnValue(100)
    await runFrames(spec, [{}], 'm6')
    fire('devicemotion', { acceleration: { x: 20, y: 0, z: 0 } })
    const [a] = await runFrames(spec, [{}], 'm6')
    expect(a.get('shake')).toBe(1)
    vi.restoreAllMocks()
  })

  it('does not count a reading left over from before the node started as a shake', async () => {
    await runFrames(spec, [{}], 'm5')
    fire('devicemotion', { acceleration: { x: 20, y: 0, z: 0 } })
    resetNodeState() // Stop; the service keeps the last reading
    const [restarted] = await runFrames(spec, [{}], 'm5')
    expect(restarted.get('shake')).toBe(0)
  })

  it('stops listening when the node stops', async () => {
    await runFrames(spec, [{}], 'm3')
    resetNodeState()
    fire('deviceorientation', { gamma: 45 })
    resetMotion()
    const [out] = await runFrames(spec, [{}], 'm3')
    expect(out.get('tiltX')).toBe(0)
  })

  it('asks iOS for permission inside the Allow motion tap, and says what to do until then', async () => {
    const requestPermission = vi.fn(async () => 'granted' as const)
    vi.stubGlobal('DeviceMotionEvent', { requestPermission })
    vi.stubGlobal('DeviceOrientationEvent', { requestPermission })
    const [before] = await runFrames(spec, [{}], 'm4')
    expect(before.get('status')).toBe('tap Allow motion')
    const done = spec.actions!.allow('m4')
    expect(requestPermission).toHaveBeenCalledTimes(2) // both prompts start synchronously
    expect(await done).toBe('Motion allowed')
    const [after] = await runFrames(spec, [{}], 'm4')
    expect(after.get('status')).toMatch(/waiting for motion/)
  })

  it('says when there is nothing to allow (desktop browsers, Android)', async () => {
    expect(await spec.actions!.allow('m6')).toMatch(/Nothing to allow here/)
  })

  it('declares the motion requirement and binds its button to an action', () => {
    expect(spec.requires).toEqual(['deviceMotion'])
    expect(Object.keys(spec.actions!)).toEqual(['allow'])
  })
})
