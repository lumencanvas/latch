/** What a device picker offers as the browser comes to know more: permission given, one unplugged. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/services/midi/midi', () => ({ midiPortNames: async (way: string) => (way === 'input' ? ['Nano'] : []) }))

const USB = 'a'.repeat(64)
const device = (kind: string, deviceId: string, label: string) => ({ kind, deviceId, label })
let there: ReturnType<typeof device>[]
let events: EventTarget
let permission: EventTarget

const settle = () => new Promise((resolve) => setTimeout(resolve))
/** The module fresh, as a page has it: it reads the devices once, then when told to. */
const picker = async () => (await import('@/composables/useDeviceEnumeration')).getDeviceOptions

beforeEach(() => {
  vi.resetModules()
  // Before a person allows it, the browser says there's a microphone and no more.
  there = [device('audioinput', '', ''), device('videoinput', '', '')]
  events = new EventTarget()
  permission = new EventTarget()
  vi.stubGlobal('navigator', {
    mediaDevices: Object.assign(events, { enumerateDevices: async () => there }),
    permissions: {
      query: async ({ name }: { name: string }) => {
        if (name === 'camera') throw new TypeError('not a permission here')
        return permission
      },
    },
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('getDeviceOptions', () => {
  it('names the microphones once the person allows one, and follows what is plugged in', async () => {
    const options = await picker()
    options('audio-input')
    await settle()
    expect(options('audio-input').map((o) => o.label)).toEqual(['Default Microphone'])

    there = [device('audioinput', 'default', 'Default - Desk'), device('audioinput', 'desk', 'Desk'), device('audioinput', USB, 'USB mic')]
    permission.dispatchEvent(new Event('change'))
    await settle()
    expect(options('audio-input')).toEqual([
      { value: 'default', label: 'Default Microphone' },
      { value: 'desk', label: 'Desk' },
      { value: USB, label: 'USB mic' },
    ])
    expect(options('video-input').map((o) => o.label)).toEqual(['Default Camera'])

    there = [there[1]]
    events.dispatchEvent(new Event('devicechange'))
    await settle()
    // The one picked is still shown, though it's gone.
    expect(options('audio-input', USB).at(-1)).toEqual({ value: USB, label: 'Saved device (not found)' })
    expect(options('audio-input', 'desk')).toHaveLength(2)
  })

  it('reads them again as it is drawn, but not each time', async () => {
    const options = await picker()
    const now = vi.spyOn(performance, 'now').mockReturnValue(5000)
    options('video-input')
    await settle()
    there = [device('videoinput', 'cam', 'Cam')]
    options('video-input')
    await settle()
    expect(options('video-input')).toHaveLength(1)
    now.mockReturnValue(7500)
    options('video-input')
    await settle()
    expect(options('video-input', 'cam').map((o) => o.label)).toEqual(['Default Camera', 'Cam'])
    now.mockRestore()
  })

  it('shows a MIDI port that is not here by its name', async () => {
    const options = await picker()
    options('midi-input')
    await settle()
    expect(options('midi-input', 'Nano').map((o) => o.label)).toEqual(['All MIDI inputs', 'Nano'])
    expect(options('midi-input', 'Launchpad').map((o) => o.label)).toEqual(['All MIDI inputs', 'Nano', 'Launchpad (not found)'])
    expect(options('midi-output', '')).toEqual([{ value: '', label: 'First MIDI output' }])
  })
})
