import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'node:events'

/**
 * E3: the desktop app's permission policy and device chooser. `electron` is mocked: a session
 * and a WebContents are plain EventEmitters, and IPC handlers are captured so the renderer's
 * reply can be simulated.
 */
const h = vi.hoisted(() => ({
  ipc: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  session: null as unknown as EventEmitter & Record<string, unknown>,
  frameOwner: new Map<unknown, unknown>(),
  sources: [] as unknown[],
}))

vi.mock('electron', async () => {
  const { EventEmitter: EE } = await import('node:events')
  const session = Object.assign(new EE(), {
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setDisplayMediaRequestHandler: vi.fn(),
  })
  h.session = session as never
  return {
    app: { on: vi.fn() },
    shell: { openExternal: vi.fn() },
    ipcMain: { handle: vi.fn((ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => h.ipc.set(ch, fn)) },
    session: { defaultSession: session },
    webContents: { fromFrame: (frame: unknown) => h.frameOwner.get(frame) },
    desktopCapturer: { getSources: vi.fn(async () => h.sources) },
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
    net: { fetch: vi.fn() },
  }
})

import { installPermissionPolicy } from '../../../src/main/security'
import { attachDeviceChooser, installDisplayMediaPicker, registerDeviceChooserIpc } from '../../../src/main/deviceChooser'

const APP = 'app://latch/index.html'

describe('permission policy', () => {
  type RequestHandler = (wc: unknown, permission: string, cb: (ok: boolean) => void, details: { requestingUrl: string; isDirectory?: boolean }) => void
  let request: RequestHandler

  beforeEach(() => {
    installPermissionPolicy()
    const calls = (h.session.setPermissionRequestHandler as ReturnType<typeof vi.fn>).mock.calls
    request = calls[calls.length - 1][0] as RequestHandler
  })

  const ask = (permission: string, url = APP, extra: { isDirectory?: boolean } = {}) => {
    let granted: boolean | undefined
    request(null, permission, (ok) => { granted = ok }, { requestingUrl: url, ...extra })
    return granted
  }

  it('grants window-management to the app (which display an output window opens on)', () => {
    expect(ask('window-management')).toBe(true)
  })

  it('still grants camera/mic and MIDI, and nothing to another origin', () => {
    expect(ask('media')).toBe(true)
    expect(ask('midi')).toBe(true)
    expect(ask('window-management', 'https://example.com/')).toBe(false)
    expect(ask('media', 'https://example.com/')).toBe(false)
  })

  it('allows display-capture for the app only; the screen chooser decides what is shared', () => {
    expect(ask('display-capture')).toBe(true)
    expect(ask('display-capture', 'https://example.com/')).toBe(false)
  })

  it('denies what the renderer reports as unavailable in the desktop app', () => {
    for (const p of ['geolocation', 'openExternal', 'unknown']) expect(ask(p), p).toBe(false)
  })

  it('grants file-system access for picked files to the app only, never for folders', () => {
    expect(ask('fileSystem', APP, { isDirectory: false })).toBe(true)
    expect(ask('fileSystem', APP, { isDirectory: true })).toBe(false)
    expect(ask('fileSystem', 'https://example.com/', { isDirectory: false })).toBe(false)
  })

  it('refuses a folder even when Electron does not say it is one', async () => {
    const { tmpdir } = await import('node:os')
    expect(ask('fileSystem', APP, { filePath: tmpdir() } as never)).toBe(false)
    expect(ask('fileSystem', APP, { filePath: `${tmpdir()}/latch-new-file-that-does-not-exist.json` } as never)).toBe(true)
  })
})

describe('HID device chooser', () => {
  function setup() {
    const sent: unknown[] = []
    const wc = Object.assign(new EventEmitter(), {
      session: h.session,
      isDestroyed: () => false,
      send: (_ch: string, msg: unknown) => sent.push(msg),
    })
    const frame = { id: 'main-frame' }
    h.frameOwner.set(frame, wc)
    attachDeviceChooser(wc as never)
    registerDeviceChooserIpc()
    return { wc, frame, sent }
  }

  const device = (id: string, name = 'Stream Deck') => ({ deviceId: id, name, vendorId: 0x0fd9, productId: 0x0080, collections: [] })
  const respond = (wc: unknown, requestId: number, deviceId: string | null) =>
    h.ipc.get('deviceChooser:respond')!(
      { sender: wc, senderFrame: { parent: null, url: APP } },
      requestId,
      deviceId,
    )

  it('lists HID devices in the renderer chooser and selects the one picked', () => {
    const { wc, frame, sent } = setup()
    const callback = vi.fn()
    const event = { preventDefault: vi.fn() }
    h.session.emit('select-hid-device', event, { deviceList: [device('d1')], frame }, callback)

    expect(event.preventDefault).toHaveBeenCalled()
    const update = sent[sent.length - 1] as { requestId: number; kind: string; devices: { id: string; detail: string }[] }
    expect(update.kind).toBe('hid')
    expect(update.devices).toEqual([{ id: 'd1', name: 'Stream Deck', detail: 'USB 0fd9:0080' }])

    // A device plugged in while the chooser is open appears.
    h.session.emit('hid-device-added', {}, { device: device('d2', 'Pad'), frame })
    expect((sent[sent.length - 1] as { devices: unknown[] }).devices).toHaveLength(2)

    expect(respond(wc, update.requestId, 'd2')).toBe(true)
    expect(callback).toHaveBeenCalledWith('d2')
    expect(sent[sent.length - 1]).toMatchObject({ requestId: update.requestId, closed: true })
  })

  it('cancels with no argument, as Electron requires for HID', () => {
    const { wc, frame, sent } = setup()
    const callback = vi.fn()
    h.session.emit('select-hid-device', { preventDefault: vi.fn() }, { deviceList: [device('d1')], frame }, callback)
    const { requestId } = sent[sent.length - 1] as { requestId: number }
    respond(wc, requestId, null)
    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback.mock.calls[0]).toEqual([])
  })

  it('refuses an id it never offered, cancelling the request', () => {
    const { wc, frame, sent } = setup()
    const callback = vi.fn()
    h.session.emit('select-hid-device', { preventDefault: vi.fn() }, { deviceList: [device('d1')], frame }, callback)
    const { requestId } = sent[sent.length - 1] as { requestId: number }
    expect(respond(wc, requestId, 'not-offered')).toBe(false)
    expect(callback.mock.calls[0]).toEqual([])
  })

  it('ignores a request from another window', () => {
    const { sent } = setup()
    const before = sent.length
    const event = { preventDefault: vi.fn() }
    h.session.emit('select-hid-device', event, { deviceList: [device('d1')], frame: { id: 'other' } }, vi.fn())
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(sent.length).toBe(before)
  })
})

describe('screen capture chooser', () => {
  type Handler = (request: Record<string, unknown>, callback: (streams: Record<string, unknown>) => void) => void
  const image = (empty = false) => ({ isEmpty: () => empty, toDataURL: () => 'data:image/png;base64,AAAA' })
  const screen = { id: 'screen:1:0', name: 'Entire screen', display_id: '1', thumbnail: image() }
  const win = { id: 'window:42:0', name: 'Notes', display_id: '', thumbnail: image(true) }

  function setup() {
    h.sources = [screen, win]
    const sent: unknown[] = []
    const wc = Object.assign(new EventEmitter(), {
      session: h.session, isDestroyed: () => false, send: (_ch: string, msg: unknown) => sent.push(msg),
    })
    const frame = { parent: null, url: APP }
    h.frameOwner.set(frame, wc)
    attachDeviceChooser(wc as never)
    registerDeviceChooserIpc()
    installDisplayMediaPicker()
    const calls = (h.session.setDisplayMediaRequestHandler as ReturnType<typeof vi.fn>).mock.calls
    const handler = calls[calls.length - 1][0] as Handler
    return { wc, frame, sent, handler }
  }
  const flush = () => new Promise((r) => setTimeout(r, 0))
  const respond = (wc: unknown, requestId: number, id: string | null) =>
    h.ipc.get('deviceChooser:respond')!({ sender: wc, senderFrame: { parent: null, url: APP } }, requestId, id)

  it('lists screens and windows with thumbnails and shares only the one picked', async () => {
    const { wc, frame, sent, handler } = setup()
    const callback = vi.fn()
    handler({ frame, userGesture: true, videoRequested: true, audioRequested: false }, callback)
    await flush()
    const update = sent[sent.length - 1] as { requestId: number; kind: string; devices: unknown[] }
    expect(update.kind).toBe('screen')
    expect(update.devices).toEqual([
      { id: 'screen:1:0', name: 'Entire screen', detail: 'Screen', thumbnail: 'data:image/png;base64,AAAA' },
      { id: 'window:42:0', name: 'Notes', detail: 'Window', thumbnail: undefined },
    ])
    respond(wc, update.requestId, 'window:42:0')
    expect(callback).toHaveBeenCalledWith({ video: win })
  })

  it('shares nothing on cancel', async () => {
    const { wc, frame, sent, handler } = setup()
    const callback = vi.fn()
    handler({ frame, userGesture: true, videoRequested: true, audioRequested: true }, callback)
    await flush()
    respond(wc, (sent[sent.length - 1] as { requestId: number }).requestId, null)
    expect(callback).toHaveBeenCalledWith({})
  })

  it('refuses without a click, from a subframe, or from another origin, without listing anything', async () => {
    const { frame, handler } = setup()
    const sub = { parent: frame, url: APP }
    const other = { parent: null, url: 'https://example.com/' }
    for (const [req, why] of [
      [{ frame, userGesture: false }, 'no gesture'],
      [{ frame: sub, userGesture: true }, 'subframe'],
      [{ frame: other, userGesture: true }, 'other origin'],
      [{ frame: null, userGesture: true }, 'no frame'],
    ] as const) {
      const callback = vi.fn()
      handler({ ...req, videoRequested: true, audioRequested: false }, callback)
      expect(callback, why).toHaveBeenCalledWith({})
    }
  })
})
