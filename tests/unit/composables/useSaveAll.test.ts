/** ⌘S / Ctrl+S saves every changed flow, in whichever view, and keeps the browser's own box away. */
import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useUIStore } from '@/stores/ui'
import { useSaveAll } from '@/composables/useSaveAll'

const saveChangedFlows = vi.hoisted(() => vi.fn(async () => true))
vi.mock('@/composables/usePersistence', () => ({
  usePersistence: () => ({ saveChangedFlows }),
  useSaveStatus: () => ({ saveError: { value: null }, saveFailures: { value: 0 } }),
}))

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
})

function press(opts: KeyboardEventInit, before?: (e: KeyboardEvent) => void): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key: 's', cancelable: true, ...opts })
  before?.(e)
  useSaveAll().onKeydown(e)
  return e
}

it('saves, once while the key is held', () => {
  expect(press({ metaKey: true }).defaultPrevented).toBe(true)
  expect(press({ metaKey: true, repeat: true }).defaultPrevented).toBe(true)
  expect(saveChangedFlows).toHaveBeenCalledOnce()
})

it('goes by the keyboard here', () => {
  expect(press({ ctrlKey: true }).defaultPrevented).toBe(false)
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32')
  expect(press({ ctrlKey: true }).defaultPrevented).toBe(true)
  expect(saveChangedFlows).toHaveBeenCalledOnce()
})

it("isn't for a plain s, another shortcut, one a code editor took, or a kiosk", () => {
  press({})
  press({ metaKey: true, shiftKey: true })
  press({ metaKey: true }, (e) => e.preventDefault())
  useUIStore().kiosk = true
  press({ metaKey: true })
  expect(saveChangedFlows).not.toHaveBeenCalled()
})
