import { describe, it, expect, vi } from 'vitest'
import { DEFAULT_EJS_DATA, EJS_VERSION, safeEjsDataPath } from '@/services/emulation/emulatorjs'

/** EmulatorJS's scripts run in the app's window: only the pinned release or our own origin. */
describe('EmulatorJS data path', () => {
  it('defaults to the pinned release', () => {
    expect(DEFAULT_EJS_DATA).toBe(`https://cdn.emulatorjs.org/${EJS_VERSION}/data/`)
    expect(safeEjsDataPath('')).toBe(DEFAULT_EJS_DATA)
  })

  it('takes the pinned release and same-origin paths', () => {
    expect(safeEjsDataPath(`https://cdn.emulatorjs.org/${EJS_VERSION}/data`)).toBe(DEFAULT_EJS_DATA)
    expect(safeEjsDataPath('/emulatorjs/data/')).toBe(`${window.location.origin}/emulatorjs/data/`)
  })

  it('refuses the moving `stable` path, other releases and other hosts', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    // Only the pinned release's data folder: its other paths aren't the pinned files.
    for (const v of ['https://cdn.emulatorjs.org/stable/data/', 'https://cdn.emulatorjs.org/latest/data/', `https://cdn.emulatorjs.org/${EJS_VERSION}/`, `https://cdn.emulatorjs.org/${EJS_VERSION}/data/src/`, 'https://evil.example/data/']) {
      expect(safeEjsDataPath(v)).toBe(DEFAULT_EJS_DATA)
    }
    warn.mockRestore()
  })
})
