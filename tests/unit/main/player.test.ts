import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Play natively: the show it writes, what it hears from `latch`, and how it ends. */
const h = vi.hoisted(() => ({
  ipc: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  userData: '',
  quit: () => {},
}))
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => h.userData, on: (_: string, fn: () => void) => { h.quit = fn } },
  ipcMain: { handle: (ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => h.ipc.set(ch, fn) },
  shell: {}, session: {}, protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() }, net: {},
}))

import { registerPlayerIpc, play, playerPath, playerState, stop, type PlayerState } from '../../../src/main/player'
import { bluetoothPicked, devicePicked, listRemembered, resetDevicesForTest } from '../../../src/main/devices'

const APP = { senderFrame: { url: 'app://latch/index.html', parent: null } }
const call = (ch: string, ...args: unknown[]) => h.ipc.get(ch)!(APP, ...args) as Promise<PlayerState>
const FLOW = { flowId: 'f1', name: 'Night', flow: '{"flow":1}', connections: '[{"id":"mqtt","password":"p"}]' }

let dir = ''
let said: PlayerState[] = []

/** A `latch` that is a few lines of JavaScript: it notes each start and stop in `log`. */
function fakeLatch(body: string): void {
  const path = join(dir, 'latch-fake')
  writeFileSync(path, `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs')
const show = process.argv[3]
const say = (e) => console.log(JSON.stringify(e))
const log = (s) => appendFileSync(${JSON.stringify(join(dir, 'log'))}, s + '\\n')
const onStop = (fn) => process.stdin.on('data', (d) => String(d).includes('stop') && fn())
${body}`)
  chmodSync(path, 0o755)
  process.env.LATCH_PLAYER = path
}
const PLAYS = `
log('start ' + process.argv[2])
say({ event: 'playing', flow: 'Night', nodes: 1 })
say({ event: 'beat', frame: 60, fps: 59.9 })
onStop(() => { log('stop'); process.exit(0) })`

const until = (what: () => boolean) => vi.waitFor(() => expect(what()).toBe(true), { timeout: 5000 })
const log = () => readFileSync(join(dir, 'log'), 'utf8').trim().split('\n')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'latch-player-'))
  h.userData = join(dir, 'user')
  mkdirSync(join(h.userData, 'assets'), { recursive: true })
  said = []
  resetDevicesForTest(join(dir, 'devices.json'))
  registerPlayerIpc({
    target: () => ({ isDestroyed: () => false, send: (_: string, s: PlayerState) => said.push(s) }) as never,
    assets: () => join(h.userData, 'assets'),
    nodes: () => join(h.userData, 'custom-nodes'),
  })
})
afterEach(async () => {
  await call('player:stop')
  delete process.env.LATCH_PLAYER
  rmSync(dir, { recursive: true, force: true })
})

describe.skipIf(process.platform === 'win32')('play natively', () => {
  const show = () => join(h.userData, 'player')

  it("lets the show speak with Kokoro only once the person agreed to what it loads", async () => {
    fakeLatch(PLAYS)
    const settings = () => JSON.parse(readFileSync(join(show(), 'show.json'), 'utf8'))
    await call('player:play', { ...FLOW, kokoro: 'yes' }) // nothing but `true` says so
    expect(settings()).not.toHaveProperty('kokoro')
    await call('player:play', { ...FLOW, kokoro: true })
    expect(settings().kokoro).toBe(true)
  })

  it('writes the show, plays it, and removes it when stopped', async () => {
    fakeLatch(PLAYS)
    expect((await call('player:play', FLOW)).flowId).toBe('f1')
    await until(() => playerState().fps === 59.9)
    expect(readFileSync(join(show(), 'flow.latch'), 'utf8')).toBe(FLOW.flow)
    // The library by path; no custom node yet, so none named.
    expect(JSON.parse(readFileSync(join(show(), 'show.json'), 'utf8'))).toEqual({ assets: join(h.userData, 'assets'), data: join(h.userData, 'played') })
    // A connection's keys, for this user alone.
    expect(statSync(join(show(), 'connections.json')).mode & 0o777).toBe(0o600)
    expect(statSync(show()).mode & 0o777).toBe(0o700)

    const after = await call('player:stop')
    expect(after).toMatchObject({ flowId: null, failed: null })
    expect(log()).toEqual(['start play', 'stop'])
    expect(existsSync(show())).toBe(false)
  })

  it('gives it the hardware picked last', async () => {
    fakeLatch(PLAYS)
    devicePicked({ type: 'serial', id: 'p1', vendorId: 0x2341, productId: 0x43, name: 'Arduino' })
    devicePicked({ type: 'serial', id: 'p2', vendorId: 0x0403, productId: 0x6001, serialNumber: 'EN1', name: 'DMX' })
    devicePicked({ type: 'hid', id: 'h1', vendorId: 0x0fd9, productId: 0x80, serialNumber: 'CL1', name: 'Stream Deck' })
    devicePicked({ type: 'hid', id: 'h2', vendorId: 0x046d, productId: 1, name: 'Some other HID device' })
    bluetoothPicked('MXW01')
    await call('player:play', FLOW)
    expect(JSON.parse(readFileSync(join(show(), 'show.json'), 'utf8'))).toMatchObject({
      serial: 'usb:0403:6001:EN1', streamDeck: 'CL1', bluetooth: 'MXW01',
    })

    // The next launch remembers them for kiosk mode, but a flow doesn't get them unasked.
    resetDevicesForTest(join(dir, 'devices.json'))
    expect(listRemembered()).toHaveLength(4)
    await call('player:play', FLOW)
    expect(JSON.parse(readFileSync(join(show(), 'show.json'), 'utf8'))).not.toHaveProperty('serial')

    // Kiosk mode does: the last of each kind. It fills the screen it's given, and hears how it goes.
    const kiosk = { display: { x: 2560, y: 400 }, onBeat: vi.fn(), onEnd: vi.fn() }
    await play(FLOW, kiosk)
    expect(JSON.parse(readFileSync(join(show(), 'show.json'), 'utf8'))).toMatchObject({
      serial: 'usb:0403:6001:EN1', streamDeck: 'CL1', kiosk: true, display: '2560,400',
    })
    await until(() => kiosk.onBeat.mock.calls.length > 0)
    await stop()
    expect(kiosk.onEnd.mock.calls).toEqual([[null]])
  })

  it("passes on each node's error, and its end", async () => {
    fakeLatch(`
say({ event: 'error', node: 'a', message: 'no camera' })
say({ event: 'error', node: 'b', message: 'no port' })
console.log('not an event')
say({ event: 'error', node: 'a', message: null })
onStop(() => process.exit(0))`)
    await call('player:play', FLOW)
    await until(() => said.some((s) => s.errors.a === 'no camera'))
    await until(() => !('a' in playerState().errors) && playerState().errors.b === 'no port')
  })

  it('says why it ended by itself', async () => {
    fakeLatch(`console.error('a driver speaks'); console.error('latch: no window: no display'); process.exitCode = 2`)
    await call('player:play', FLOW)
    await until(() => playerState().failed !== null)
    expect(playerState()).toMatchObject({ flowId: null, failed: 'no window: no display' })
    expect(existsSync(show())).toBe(false)
  })

  it('plays one at a time, however fast it is asked', async () => {
    fakeLatch(PLAYS)
    await Promise.all([call('player:play', FLOW), call('player:play', { ...FLOW, flowId: 'f2' })])
    await until(() => playerState().flowId === 'f2' && playerState().fps !== null)
    await call('player:stop')
    const lines = log()
    // Whatever started was stopped: none is left playing.
    expect(lines.filter((l) => l === 'stop').length).toBe(lines.filter((l) => l.startsWith('start')).length)
  })

  it("keeps a flow's data between plays, apart from the show, and deletes it with the flow", async () => {
    const flowId = 'V1StGXR8_Z5jdHi6B-myT'
    fakeLatch(`log(JSON.parse(readFileSync(show + '/show.json', 'utf8')).data)${PLAYS}`)
    await call('player:play', { ...FLOW, flowId })
    await until(() => playerState().fps !== null)
    const played = join(h.userData, 'played')
    expect(log()[0]).toBe(played)
    for (const id of [flowId, 'another-flow-of-mine-1']) mkdirSync(join(played, 'flows', id), { recursive: true })
    // Deleted while it plays: it stops first, so nothing writes there again.
    await call('player:forget', flowId)
    expect(playerState().flowId).toBe(null)
    for (const not of ['../../../..', '.', '', 7]) await call('player:forget', not)
    expect(readdirSync(join(played, 'flows'))).toEqual(['another-flow-of-mine-1'])
  })

  it('refuses what is not a flow, and says when there is no player', async () => {
    fakeLatch(PLAYS)
    expect((await call('player:play', { flowId: 'x' })).failed).toBe("That flow can't be played.")
    process.env.LATCH_PLAYER = join(dir, 'gone')
    expect(playerState().available).toBe(false)
    expect((await call('player:play', FLOW)).failed).toBe('This LATCH came without its native player.')
  })

  it('never takes its program from the environment once packaged', () => {
    process.env.LATCH_PLAYER = '/tmp/other'
    Object.defineProperty(process, 'resourcesPath', { value: '/App/Resources', configurable: true })
    const at = process.platform === 'darwin' ? 'LATCH Player.app/Contents/MacOS/latch' : 'latch'
    expect(playerPath(true, () => true)).toBe(`/App/Resources/player/${at}`)
  })
})
