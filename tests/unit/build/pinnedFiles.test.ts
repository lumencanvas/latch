/** scripts/pinnedFiles.ts: what the desktop build puts beside the app's page for pinnedFetch to read. */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { shippedPins, writePinnedFiles } from '../../../scripts/pinnedFiles'
import { besideThePage } from '@/services/security/pinnedFetch'
import { EMULATORJS, EMULATORJS_SYSTEM_CORES } from '@/services/security/emulatorjsPins'
import { KOKORO_TRANSFORMERS, ORT_WEB, pinOf } from '@/services/security/runtimePins'

const root = resolve(__dirname, '../../..')
const dirs: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'latch-pinned-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  vi.unstubAllGlobals()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('the files the desktop app comes with', () => {
  it("covers every system the Emulator plays, and leaves out what people opt in to", () => {
    const urls = new Set(shippedPins().map((s) => s.pin.url))
    for (const core of Object.values(EMULATORJS_SYSTEM_CORES).flat()) {
      expect(urls).toContain(pinOf(EMULATORJS, `cores/${core}-wasm.data`).url)
    }
    expect([...urls].filter((u) => u.startsWith(KOKORO_TRANSFORMERS.base))).toEqual([])
  })

  it('takes installed ones from node_modules, and names what it left out when offline', async () => {
    const out = temp()
    vi.stubGlobal('fetch', () => { throw new Error('offline builds download nothing') })
    const missing = await writePinnedFiles(root, out, true)
    const jsep = pinOf(ORT_WEB, 'ort-wasm-simd-threaded.jsep.wasm')
    const written = readFileSync(join(out, besideThePage(jsep)))
    expect(createHash('sha256').update(written).digest('base64')).toBe(jsep.sha256)
    expect(missing).not.toContain(jsep.url)
  })

  it('takes neither an installed file nor a download that is not the pinned one', async () => {
    const other = temp()
    const dist = join(other, 'node_modules/onnxruntime-web/dist')
    mkdirSync(dist, { recursive: true })
    writeFileSync(join(dist, 'ort-wasm-simd-threaded.jsep.mjs'), 'something else')
    expect(await writePinnedFiles(other, temp(), true)).toHaveLength(shippedPins().length)
    const fetched = vi.fn(async () => new Response('<title>captive portal</title>'))
    vi.stubGlobal('fetch', fetched)
    await expect(writePinnedFiles(other, temp(), false)).rejects.toThrow(/is not the pinned file/)
    await new Promise((r) => setTimeout(r, 20))
    expect(fetched.mock.calls.length).toBeLessThan(shippedPins().length / 2) // the first failure stops the rest
  })
})
