import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

vi.mock('@/composables/usePersistence', () => ({
  usePersistence: () => ({ saveFlow: async () => {}, saveChangedFlows: async () => {}, deleteFlow: async () => {} }),
}))

import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'
import { getExecutionEngine } from '@/engine/ExecutionEngine'
import { FORMAT, FORMAT_VERSION } from '@/services/fileFormat'
import { looksLikeFlowText, useFlowLibrary } from '@/composables/useFlowLibrary'

describe('flow library: open vs saved flows', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('closing a tab keeps the flow; closing the active one switches to a neighbour', () => {
    const s = useFlowsStore()
    const a = s.createFlow('A')
    const b = s.createFlow('B')
    expect(s.activeFlowId).toBe(b.id)
    s.closeFlow(b.id)
    expect(s.mainFlows.map((f) => f.name)).toEqual(['A', 'B'])
    expect(s.openFlows.map((f) => f.name)).toEqual(['A'])
    expect(s.activeFlowId).toBe(a.id)
  })

  it('closing the last tab opens a fresh Untitled flow, and reopening restores the tab', () => {
    const s = useFlowsStore()
    const a = s.createFlow('A')
    const changed = s.closeFlow(a.id)
    expect(changed).toHaveLength(2)
    expect(s.openFlows.map((f) => f.name)).toEqual(['Untitled Flow'])
    s.openFlow(a.id)
    expect(s.openFlows.map((f) => f.name)).toContain('A')
    expect(s.activeFlowId).toBe(a.id)
  })

  it('one flow round-trips: its exported JSON is recognised and imports as a new, open flow', () => {
    const s = useFlowsStore()
    const a = s.createFlow('Share Me')
    const json = s.exportFlow(a.id)
    expect(looksLikeFlowText(json)).toBe(true)
    expect(looksLikeFlowText('hello')).toBe(false)
    expect(looksLikeFlowText('{"not":"latch"}')).toBe(false)
    const r = s.importFlows(json, { replace: false })
    expect(r.success).toBe(true)
    expect(r.flowIds).toHaveLength(1)
    const imported = s.getFlowById(r.flowIds![0])!
    expect(imported.name).toContain('Share Me')
    expect(imported.open).toBe(true)
  })

  it('an import never starts by itself: while playing, it stops before opening the new flow', async () => {
    const s = useFlowsStore()
    // A file naming its active flow (a flow with subflows, Export All): the import switches to it.
    const friend = s.createFlow('From a friend').id
    const json = JSON.stringify({ format: FORMAT, formatVersion: FORMAT_VERSION, activeFlowId: friend, exportedFlows: [JSON.parse(s.exportFlow(friend))] })
    const runtime = useRuntimeStore()
    // The import switches the active flow itself: the stop must land first, or the running engine
    // picks the new flow up while the import is being saved.
    const playingAtStop: Array<string | undefined> = []
    const stop = vi.spyOn(getExecutionEngine(), 'stop').mockImplementation(() => { playingAtStop.push(s.activeFlow?.name); runtime.stop() })
    const here = s.createFlow('Mine')
    s.setActiveFlow(here.id)
    const notes: string[] = []
    vi.spyOn(useUIStore(), 'notify').mockImplementation((m: string) => { notes.push(m); return 0 as never })
    const lib = useFlowLibrary()

    runtime.status = 'running'
    expect(await lib.importText(json)).toBe(true)
    expect([stop.mock.calls.length, runtime.status, s.activeFlow?.name]).toEqual([1, 'stopped', expect.stringContaining('From a friend')])
    expect(notes.at(-1)).toMatch(/Stopped: press Play to run it$/)
    expect(playingAtStop).toEqual(['Mine'])

    // An agent's import too (its tool asked the person already).
    s.setActiveFlow(here.id)
    runtime.status = 'running'
    expect(await lib.importText(json, { untrusted: true })).toBe(true)
    expect([playingAtStop, runtime.status]).toEqual([['Mine', 'Mine'], 'stopped'])

    expect(await lib.importText(json)).toBe(true) // stopped already: nothing to stop
    expect(stop.mock.calls.length).toBe(2)
    expect(notes.at(-1)).not.toMatch(/Stopped/)
    stop.mockRestore()
  })
})
