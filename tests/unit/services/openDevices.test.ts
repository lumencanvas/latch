/** Cameras and microphones by device: which one opens, and that none is ever left on. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const h = {
    devices: [] as { deviceId: string; label: string }[],
    /** Whether the browser tells its devices apart: only once it may listen. */
    allowed: true,
    made: [] as { deviceId?: string; opens: number }[],
  }
  /** Tone's UserMedia, as its source has it: the device by id or label, else the first. */
  class UserMedia {
    deviceId?: string
    opens = 0
    constructor() {
      h.made.push(this)
    }
    static async enumerateDevices() {
      return h.allowed ? h.devices : h.devices.map(() => ({ deviceId: '', label: '' }))
    }
    async open(device?: string) {
      const all = await UserMedia.enumerateDevices()
      this.deviceId = (all.find((d) => d.deviceId === device || d.label === device) ?? all[0]).deviceId
      h.allowed = true
      this.opens++
      return this
    }
    close() {}
  }
  return { h, UserMedia }
})
vi.mock('tone', () => ({ UserMedia: h.UserMedia }))

import { microphones } from '@/services/audio/microphones'
import { OpenDevices } from '@/services/openDevices'
import { cameras } from '@/services/visual/cameras'

describe('OpenDevices', () => {
  /** Devices the test opens by hand: each start waits for its answer. */
  function devices() {
    const answers: Array<{ yes: (opened: string) => void; no: (e: Error) => void }> = []
    const stopped: string[] = []
    const open = new OpenDevices<string>(() => new Promise((yes, no) => answers.push({ yes, no })), (d) => stopped.push(d))
    return { open, answers, stopped }
  }

  it('has one a device, opened together and closed apart', async () => {
    const { open, answers, stopped } = devices()
    const both = [open.open('desk'), open.open('usb')]
    expect(open.get('desk')).toBeNull()
    answers[1].yes('USB')
    answers[0].yes('Desk')
    expect(await Promise.all(both)).toEqual(['Desk', 'USB'])
    open.close('desk')
    expect([open.get('desk'), open.get('usb'), stopped]).toEqual([null, 'USB', ['Desk']])
  })

  it('lets go of one that opens after it was closed, or asked for again', async () => {
    const { open, answers, stopped } = devices()
    const closed = open.open('usb')
    open.close('usb')
    answers[0].yes('late')
    await expect(closed).rejects.toMatchObject({ name: 'AbortError' })

    const [first, second] = [open.open('usb'), open.open('usb')]
    answers[2].yes('second')
    answers[1].yes('first')
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    expect(await second).toBe('second')
    expect([stopped, open.get('usb')]).toEqual([['late', 'first'], 'second'])
  })

  it('has nothing where one was refused', async () => {
    const { open, answers } = devices()
    const refused = open.open('usb')
    answers[0].no(new Error('NotAllowedError'))
    await expect(refused).rejects.toThrow('NotAllowedError')
    expect(open.get('usb')).toBeNull()
  })
})

describe('microphones', () => {
  beforeEach(() => {
    Object.assign(h.h, { devices: [{ deviceId: 'desk', label: 'Desk mic' }, { deviceId: 'usb', label: 'USB mic' }], allowed: true })
    h.h.made.length = 0
  })
  afterEach(() => ['default', 'usb', 'Desk mic', 'unplugged'].forEach((d) => microphones.close(d)))

  it('open the one picked even when the browser named none until it was allowed', async () => {
    h.h.allowed = false
    expect(await microphones.open('usb')).toMatchObject({ deviceId: 'usb', opens: 2 })
  })

  it('open one known by its name once, and the default for one that is not here', async () => {
    expect(await microphones.open('Desk mic')).toMatchObject({ deviceId: 'desk', opens: 1 })
    expect(await microphones.open('unplugged')).toMatchObject({ deviceId: 'desk', opens: 1 })
    expect(await microphones.open('default')).toMatchObject({ deviceId: 'desk', opens: 1 })
  })
})

describe('cameras', () => {
  const saved = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
  afterEach(() => {
    cameras.close('usb')
    vi.restoreAllMocks()
    if (saved) Object.defineProperty(navigator, 'mediaDevices', saved)
    else delete (navigator as unknown as Record<string, unknown>).mediaDevices
  })

  it('ask for the device picked, and stop a camera that cannot play', async () => {
    // happy-dom's <video> takes only its own MediaStream, and can't play.
    let source: unknown = null
    vi.spyOn(HTMLMediaElement.prototype, 'srcObject', 'set').mockImplementation((s) => void (source = s))
    vi.spyOn(HTMLMediaElement.prototype, 'srcObject', 'get').mockImplementation(() => source as MediaStream)
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    const stop = vi.fn()
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop }] }))
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })

    await cameras.open('usb')
    expect(getUserMedia).toHaveBeenLastCalledWith({ video: { width: { ideal: 640 }, height: { ideal: 480 }, deviceId: { ideal: 'usb' } } })
    expect(stop).not.toHaveBeenCalled()
    cameras.close('usb')
    expect(stop).toHaveBeenCalledTimes(1)

    play.mockRejectedValueOnce(new Error('no'))
    await expect(cameras.open('default')).rejects.toThrow('no')
    expect(getUserMedia).toHaveBeenLastCalledWith({ video: { width: { ideal: 640 }, height: { ideal: 480 } } })
    expect(stop).toHaveBeenCalledTimes(2)
  })
})
