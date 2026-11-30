import { describe, it, expect, afterEach, vi } from 'vitest'
import { getPlatformCapabilities, resolveNodeRequirement, NODE_REQUIREMENT_IDS } from '@/utils/platform'
import { validateDefinition } from '@/services/customNodes/validator'

/**
 * E3 capabilities. In a browser each follows the API's presence; in the desktop app a
 * capability is true only where src/main grants it, and false otherwise.
 */

const ALL_APIS = {
  navigator: {
    userAgent: 'Mozilla/5.0 Chrome/126',
    maxTouchPoints: 5,
    mediaDevices: { getUserMedia: () => {}, getDisplayMedia: () => {} },
    hid: {}, xr: {}, wakeLock: {}, geolocation: {},
  },
  window: { getScreenDetails: () => {}, showOpenFilePicker: () => {} },
}

function stub(electron: boolean) {
  vi.stubGlobal('navigator', ALL_APIS.navigator)
  vi.stubGlobal('DeviceMotionEvent', class {})
  vi.stubGlobal('MediaRecorder', class {})
  for (const [k, v] of Object.entries(ALL_APIS.window)) vi.stubGlobal(k, v)
  if (electron) (window as unknown as Record<string, unknown>).electronAPI = { isElectron: true }
  else delete (window as unknown as Record<string, unknown>).electronAPI
}

afterEach(() => {
  vi.unstubAllGlobals()
  delete (window as unknown as Record<string, unknown>).electronAPI
})

describe('E3 capabilities', () => {
  it('follow the browser APIs on the web', () => {
    stub(false)
    expect(getPlatformCapabilities()).toMatchObject({
      deviceMotion: true, screenCapture: true, windowManagement: true, webHid: true, webXr: true,
      fileSystemAccess: true, mediaRecorder: true, wakeLock: true, geolocation: true,
    })
  })

  it('reports no motion sensors on a desktop browser without touch, though the API exists', () => {
    stub(false)
    vi.stubGlobal('navigator', { ...ALL_APIS.navigator, maxTouchPoints: 0 })
    expect(getPlatformCapabilities().deviceMotion).toBe(false)
  })

  it('are false on the web when the APIs are missing', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Firefox/130', mediaDevices: {} })
    vi.stubGlobal('DeviceMotionEvent', undefined)
    vi.stubGlobal('MediaRecorder', undefined)
    const caps = getPlatformCapabilities()
    for (const key of ['deviceMotion', 'screenCapture', 'webHid', 'webXr', 'mediaRecorder', 'wakeLock', 'geolocation'] as const) {
      expect(caps[key], key).toBe(false)
    }
  })

  it('in the desktop app, are true only where the main process grants them', () => {
    stub(true)
    expect(getPlatformCapabilities()).toMatchObject({
      // granted: window-management permission, the HID and screen choosers; MediaRecorder needs nothing
      windowManagement: true, webHid: true, screenCapture: true, mediaRecorder: true,
      // granted for picked files (Open File / Save File, 4.3)
      fileSystemAccess: true,
      // no sensors / not granted / not supported in Electron
      deviceMotion: false, webXr: false, wakeLock: false, geolocation: false,
    })
  })

  it('back a node requirement with a reason and a suggestion when missing', () => {
    vi.stubGlobal('navigator', { userAgent: '', mediaDevices: {} })
    const status = resolveNodeRequirement('screenCapture')
    expect(status.available).toBe(false)
    expect(status.reason).toMatch(/screen capture/i)
    expect(status.suggestion).toBeTruthy()
  })

  it('every requirement id resolves, and custom nodes may declare the new ones', () => {
    for (const id of NODE_REQUIREMENT_IDS) expect(typeof resolveNodeRequirement(id).available).toBe('boolean')
    expect(NODE_REQUIREMENT_IDS).toEqual(expect.arrayContaining(['webHid', 'screenCapture', 'deviceMotion', 'geolocation']))
  })
})

describe('custom node requirements', () => {
  it('accepts a new requirement and still rejects an unknown one', () => {
    const base = {
      id: 'my-node', name: 'My Node', version: '1.0.0', category: 'custom', description: 'x', icon: 'box',
      platforms: ['web'], inputs: [], outputs: [], controls: [],
    }
    expect(validateDefinition({ ...base, requires: ['webHid'] }).requires).toEqual(['webHid'])
    expect(() => validateDefinition({ ...base, requires: ['telepathy'] })).toThrow(/requires\[0\] must be one of/)
  })
})
