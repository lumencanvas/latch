import { describe, it, expect, vi } from 'vitest'
import { noticeFor, watchDesktopUpdates, type DesktopUpdateState } from '@/services/desktopUpdates'

/** The renderer half of desktop updates: one notice per version and state, on the desktop only. */
function fakeApi(initial: DesktopUpdateState) {
  let listener: ((s: DesktopUpdateState) => void) | null = null
  return {
    api: {
      get: async () => initial,
      install: vi.fn(async () => true),
      onChange: (cb: (s: DesktopUpdateState) => void) => { listener = cb; return () => { listener = null } },
    },
    push: (s: DesktopUpdateState) => listener?.(s),
  }
}
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('desktop update notice', () => {
  it('words: available with a Download button; downloaded with Restart', () => {
    expect(noticeFor({ current: '1.11.0', latest: null, ready: false })).toBeNull()
    expect(noticeFor({ current: '1.11.0', latest: '1.12.0', ready: false })).toMatchObject({ label: 'Download', restarts: false })
    expect(noticeFor({ current: '1.11.0', latest: '1.12.0', ready: true })).toMatchObject({ label: 'Restart', restarts: true, message: expect.stringContaining('saved first') })
  })

  it('shows each state once, and the button asks main to install', async () => {
    const { api, push } = fakeApi({ current: '1.11.0', latest: '1.12.0', ready: false })
    const shown: string[] = []
    let press: (() => Promise<void>) | null = null
    const { stop } = watchDesktopUpdates((n, p) => { shown.push(n.label); press = p }, { api })
    await flush()
    push({ current: '1.11.0', latest: '1.12.0', ready: false }) // the daily check again
    push({ current: '1.11.0', latest: '1.12.0', ready: true })
    expect(shown).toEqual(['Download', 'Restart'])
    await press!()
    expect(api.install).toHaveBeenCalledTimes(1)
    stop()
    push({ current: '1.11.0', latest: '1.13.0', ready: true })
    expect(shown).toHaveLength(2)
  })

  it('does nothing on the web', () => {
    const show = vi.fn()
    watchDesktopUpdates(show)
    expect(show).not.toHaveBeenCalled()
  })

  it("doesn't restart when saving fails (the quit would lose the changes), and says so", async () => {
    const { api } = fakeApi({ current: '1.11.0', latest: '1.12.0', ready: true })
    const unsaved = vi.fn()
    let saved = false
    let press: (() => Promise<void>) | null = null
    watchDesktopUpdates((_n, p) => { press = p }, { api, save: async () => saved, unsaved })
    await flush()
    await press!()
    expect(api.install).not.toHaveBeenCalled()
    expect(unsaved).toHaveBeenCalledTimes(1)
    saved = true
    await press!()
    expect(api.install).toHaveBeenCalledTimes(1)
  })

  it('a notice that arrives during a performance waits until it ends; only the newest', async () => {
    const { api, push } = fakeApi({ current: '1.11.0', latest: '1.12.0', ready: false })
    const shown: string[] = []
    let performing = true
    const watch = watchDesktopUpdates((n) => shown.push(n.label), { api, busy: () => performing })
    await flush()
    push({ current: '1.11.0', latest: '1.12.0', ready: true })
    expect(shown).toEqual([])
    watch.idle()
    expect(shown).toEqual([])
    performing = false
    watch.idle()
    expect(shown).toEqual(['Restart'])
    watch.idle()
    expect(shown).toEqual(['Restart'])
  })
})
