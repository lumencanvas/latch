import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Export App, main's half: where it goes, the show `latch export` is given, and what it says. */
const h = vi.hoisted(() => ({
  ipc: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  userData: '',
  picked: { canceled: false, filePaths: ['/Users/me/Apps'] },
  shown: [] as string[],
}))
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => h.userData, on: vi.fn() },
  BrowserWindow: { fromWebContents: () => ({}) },
  dialog: { showOpenDialog: async () => h.picked },
  shell: { showItemInFolder: (path: string) => h.shown.push(path) },
  ipcMain: { handle: (ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => h.ipc.set(ch, fn) },
  session: {}, protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() }, net: {},
}))

import { registerExportIpc, type AppExport } from '../../../src/main/exportApp'
import { resetDevicesForTest } from '../../../src/main/devices'

const FLOW = { flowId: 'f1', name: 'Night', flow: '{"flow":1}', connections: '[{"id":"mqtt"}]' }
const exportApp = (request: unknown, window: unknown) =>
  h.ipc.get('player:export')!({ senderFrame: { url: 'app://latch/index.html', parent: null } }, request, window) as Promise<AppExport>

let dir = ''
/** A `latch` that keeps what it was given, then does `body`. */
function fakeLatch(body: string): void {
  const path = join(dir, 'latch-fake')
  writeFileSync(path, `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs')
const args = process.argv.slice(2)
const file = (name) => readFileSync(args[1] + '/' + name, 'utf8')
writeFileSync(${JSON.stringify(join(dir, 'given'))}, JSON.stringify({ args, flow: file('flow.latch'), settings: JSON.parse(file('show.json')) }))
${body}`)
  chmodSync(path, 0o755)
  process.env.LATCH_PLAYER = path
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'latch-export-'))
  h.userData = join(dir, 'user')
  mkdirSync(join(h.userData, 'assets'), { recursive: true })
  h.picked = { canceled: false, filePaths: ['/Users/me/Apps'] }
  h.shown = []
  resetDevicesForTest(join(dir, 'devices.json'))
  registerExportIpc({ assets: () => join(h.userData, 'assets'), nodes: () => join(h.userData, 'custom-nodes') })
})
afterEach(() => {
  delete process.env.LATCH_PLAYER
  rmSync(dir, { recursive: true, force: true })
})

describe.skipIf(process.platform === 'win32')('export app', () => {
  const show = () => join(h.userData, 'export')

  it('gives latch the show and where it goes, shows what it made, and leaves nothing behind', async () => {
    fakeLatch(`console.log('/Users/me/Apps/Night.app')`)
    expect(await exportApp(FLOW, 'kiosk')).toEqual({ path: '/Users/me/Apps/Night.app' })
    expect(JSON.parse(readFileSync(join(dir, 'given'), 'utf8'))).toEqual({
      args: ['export', show(), '--to', '/Users/me/Apps'],
      flow: FLOW.flow,
      // The library is there; there's no custom node, so no folder of them.
      settings: { assets: join(h.userData, 'assets'), kiosk: true },
    })
    expect(h.shown).toEqual(['/Users/me/Apps/Night.app'])
    expect(existsSync(show())).toBe(false)
  })

  it('says what latch said went wrong, and makes nothing when the dialog is cancelled', async () => {
    fakeLatch(`console.error('noise'); console.error('latch: the disk is full'); process.exit(2)`)
    expect(await exportApp(FLOW, 'window')).toEqual({ error: 'the disk is full' })
    expect(existsSync(show())).toBe(false)
    rmSync(join(dir, 'given'))
    h.picked = { canceled: true, filePaths: [] }
    expect(await exportApp(FLOW, 'window')).toEqual({ cancelled: true })
    expect(existsSync(join(dir, 'given'))).toBe(false)
  })

  it("refuses what isn't a show, and a window it doesn't know", async () => {
    fakeLatch('')
    expect(await exportApp({ flowId: 'f' }, 'window')).toEqual({ error: "That flow can't be exported." })
    expect(await exportApp(FLOW, '--player')).toEqual({ error: "That flow can't be exported." })
    delete process.env.LATCH_PLAYER
    process.env.LATCH_PLAYER = join(dir, 'none')
    expect(await exportApp(FLOW, 'window')).toEqual({ error: 'This LATCH came without its native player.' })
  })
})
