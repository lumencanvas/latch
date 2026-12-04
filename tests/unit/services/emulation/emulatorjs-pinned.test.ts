/**
 * EmulatorJS from the CDN runs only pinned files (decision 30): its scripts are checked before any
 * runs, and every file it downloads itself (core report, core, decompressor) goes through the pins,
 * with anything unpinned refused.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { CORE_LIST } from '@/services/emulation/coreMap'
import { DEFAULT_EJS_DATA, EJS_VERSION, EmulatorJSLoader } from '@/services/emulation/emulatorjs'
import { EMULATORJS, EMULATORJS_PINNED_VERSION, EMULATORJS_SCRIPTS, EMULATORJS_SYSTEM_CORES } from '@/services/security/emulatorjsPins'

const fetched: string[] = []
let failing: string | null = null
const bytesOf = (name: string) => new TextEncoder().encode(name.endsWith('.json') ? JSON.stringify({ name }) : `bytes of ${name}`)
vi.mock('@/services/security/pinnedFetch', () => ({
  fetchPinned: vi.fn(async (pin: { url: string }, opts?: { progress?: (f: number) => void }) => {
    const name = pin.url.slice(DEFAULT_EJS_DATA.length)
    fetched.push(name)
    if (name === failing) throw new Error("EmulatorJS's download was incomplete or not the expected file, so it was not run")
    opts?.progress?.(0.5)
    return bytesOf(name)
  }),
}))

/** Stands in for the EmulatorJS class its scripts define. */
const made: FakeEJS[] = []
const originalCalls: unknown[][] = []
class FakeEJS {
  handlers: Record<string, () => void> = {}
  constructor(public player: string, public config: Record<string, unknown>) { made.push(this) }
  downloadFile(...args: unknown[]): Promise<unknown> { originalCalls.push(args); return Promise.resolve('original') }
  on(event: string, cb: () => void) { this.handlers[event] = cb }
}
const appended: string[] = []
beforeEach(() => {
  fetched.length = 0
  made.length = 0
  originalCalls.length = 0
  appended.length = 0
  failing = null
  vi.spyOn(document.head, 'appendChild').mockImplementation(<T extends Node>(el: T): T => {
    const e = el as unknown as HTMLElement & { onload?: () => void }
    appended.push(e.tagName)
    if (e.tagName === 'SCRIPT') {
      ;(window as unknown as { EmulatorJS: unknown }).EmulatorJS = FakeEJS
      queueMicrotask(() => e.onload?.())
    }
    return el
  })
})
afterEach(() => vi.restoreAllMocks())

describe('EmulatorJS pins', () => {
  it('cover the release LATCH loads, from where it loads it', () => {
    expect(EMULATORJS_PINNED_VERSION).toBe(EJS_VERSION)
    expect(EMULATORJS.base).toBe(DEFAULT_EJS_DATA)
    for (const f of ['emulator.css', ...EMULATORJS_SCRIPTS, 'compression/extract7z.js', 'compression/extractzip.js', 'compression/libunrar.js', 'compression/libunrar.wasm']) {
      expect(EMULATORJS.files[f], f).toBeDefined()
    }
  })

  it('cover every core each system LATCH offers can run, in all four builds', () => {
    for (const spec of CORE_LIST) {
      // A name EmulatorJS doesn't know as a system would be fetched as a core of that name, which doesn't exist.
      expect(EMULATORJS_SYSTEM_CORES[spec.core], `${spec.label} (${spec.core})`).toBeDefined()
      for (const core of EMULATORJS_SYSTEM_CORES[spec.core]) {
        for (const build of ['', '-legacy', '-thread', '-thread-legacy']) expect(EMULATORJS.files[`cores/${core}${build}-wasm.data`], `${core}${build}`).toBeDefined()
        expect(EMULATORJS.files[`cores/reports/${core}.json`]).toBeDefined()
      }
    }
  })
})

describe('EmulatorJS from the CDN', () => {
  const boot = (loader: EmulatorJSLoader, extra: Record<string, unknown> = {}) =>
    loader.boot({ core: 'nes', gameUrl: 'blob:rom', pathToData: DEFAULT_EJS_DATA, ...extra })

  it('runs none of its scripts when one is not the pinned file, and tries again next time', async () => {
    failing = 'src/shaders.js'
    const loader = new EmulatorJSLoader(document.createElement('div'))
    await expect(boot(loader)).rejects.toThrow(/not the expected file/)
    expect(appended).toEqual([])
    expect(made).toEqual([])

    failing = null
    await boot(loader)
    expect(appended).toEqual(['STYLE', ...EMULATORJS_SCRIPTS.map(() => 'SCRIPT')])
    expect(fetched).toEqual(expect.arrayContaining(['emulator.css', ...EMULATORJS_SCRIPTS]))
    expect(made).toHaveLength(1)
    // Its own IndexedDB cache is off, so a core it kept can't run unchecked.
    expect(made[0].config).toMatchObject({ system: 'nes', dataPath: DEFAULT_EJS_DATA, gameUrl: 'blob:rom', disableDatabases: true, startOnLoad: true })
  })

  it("routes its downloads through the pins and refuses what isn't pinned", async () => {
    const onError = vi.fn()
    const loader = new EmulatorJSLoader(document.createElement('div'))
    await boot(loader, { onError })
    const emu = made[0]

    const progress = vi.fn()
    const core = (await emu.downloadFile('cores/fceumm-wasm.data', progress, false, { responseType: 'arraybuffer', method: 'GET' })) as { data: ArrayBuffer }
    expect(new Uint8Array(core.data)).toEqual(bytesOf('cores/fceumm-wasm.data'))
    expect(progress).toHaveBeenCalledWith(' 50%')
    expect(await emu.downloadFile('cores/reports/fceumm.json', null, false, { responseType: 'text', method: 'GET' })).toEqual({ data: { name: 'cores/reports/fceumm.json' }, headers: {} })
    // Its fallback names the CDN in full.
    expect(await emu.downloadFile(`${DEFAULT_EJS_DATA}cores/fceumm-wasm.data`, null, true, { responseType: 'arraybuffer', method: 'GET' })).toMatchObject({ headers: {} })
    expect(onError).not.toHaveBeenCalled()

    const before = fetched.length
    expect(await emu.downloadFile('cores/gbc-wasm.data', null, false, { responseType: 'arraybuffer', method: 'GET' })).toBe(-1)
    expect(await emu.downloadFile('https://cdn.emulatorjs.org/stable/data/cores/fceumm-wasm.data', null, true, { method: 'GET' })).toBe(-1)
    expect(fetched.length).toBe(before) // never downloaded
    expect(onError).toHaveBeenCalledTimes(2)

    failing = 'cores/snes9x-wasm.data'
    expect(await emu.downloadFile('cores/snes9x-wasm.data', null, false, { responseType: 'arraybuffer', method: 'GET' })).toBe(-1)
    expect(onError).toHaveBeenLastCalledWith(expect.stringMatching(/not the expected file/))
    expect(originalCalls).toEqual([])

    // The ROM (a blob: URL) is EmulatorJS's own business.
    expect(await emu.downloadFile('blob:rom', null, true, { responseType: 'arraybuffer', method: 'GET' })).toBe('original')
  })

  it("tells only the node whose emulator asked: a stopped one's downloads go on, unheard", async () => {
    const first = vi.fn()
    const second = vi.fn()
    const loader = new EmulatorJSLoader(document.createElement('div'))
    await boot(loader, { onError: first })
    const old = made.at(-1)!
    await boot(loader, { onError: second }) // Load again: the old instance isn't really gone
    const current = made.at(-1)!
    expect(await old.downloadFile('cores/gbc-wasm.data', null, false, { method: 'GET' })).toBe(-1)
    expect(first).not.toHaveBeenCalled()
    expect(second).not.toHaveBeenCalled()
    expect(await current.downloadFile('cores/gbc-wasm.data', null, false, { method: 'GET' })).toBe(-1)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('tries again after a script fails to run, running only the ones that did not', async () => {
    vi.resetModules()
    const fresh = await import('@/services/emulation/emulatorjs')
    let scripts = 0
    vi.mocked(document.head.appendChild).mockImplementation(<T extends Node>(el: T): T => {
      const e = el as unknown as HTMLElement & { onload?: () => void; onerror?: () => void }
      appended.push(e.tagName)
      if (e.tagName === 'SCRIPT') {
        scripts++
        if (scripts === 3) queueMicrotask(() => e.onerror?.())
        else { (window as unknown as { EmulatorJS: unknown }).EmulatorJS = FakeEJS; queueMicrotask(() => e.onload?.()) }
      }
      return el
    })
    const loader = new fresh.EmulatorJSLoader(document.createElement('div'))
    await expect(loader.boot({ gameUrl: 'blob:rom', core: 'nes' })).rejects.toThrow(/didn't run/)
    expect(appended).toEqual(['STYLE', 'SCRIPT', 'SCRIPT', 'SCRIPT'])
    appended.length = 0
    await loader.boot({ gameUrl: 'blob:rom', core: 'nes' })
    expect(appended).toEqual(EMULATORJS_SCRIPTS.slice(2).map(() => 'SCRIPT')) // the third on; no second stylesheet
    expect(made.at(-1)!.config).toMatchObject({ system: 'nes' })
  })

  it('starts nothing when stopped while loading', async () => {
    const loader = new EmulatorJSLoader(document.createElement('div'))
    const booting = boot(loader)
    loader.teardown()
    await booting
    expect(made).toEqual([])
  })
})
