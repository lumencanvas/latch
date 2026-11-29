import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { defineComponent, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import { getExecutionEngine } from '@/engine/ExecutionEngine'
import { useExecutionEngine } from '@/composables/useExecutionEngine'
import { migrateDocument } from '@/services/fileFormat'

/** E10: a flow can be marked to keep running while the window is hidden; it's saved with the flow. */

beforeEach(() => setActivePinia(createPinia()))

describe('flow "run in background" flag', () => {
  it('is off by default and toggles, marking the flow dirty', () => {
    const flows = useFlowsStore()
    const f = flows.createFlow('Install')
    expect(f.runInBackground).toBeUndefined()
    flows.setRunInBackground(f.id, true)
    expect(flows.flows.find((x) => x.id === f.id)).toMatchObject({ runInBackground: true, dirty: true })
    flows.setRunInBackground(f.id, false)
    expect(flows.flows.find((x) => x.id === f.id)?.runInBackground).toBeUndefined()
  })

  it('round-trips through a .latch file, and is left out when off', () => {
    const flows = useFlowsStore()
    const f = flows.createFlow('Install')
    flows.setRunInBackground(f.id, true)
    const json = flows.exportFlow(f.id)
    expect(JSON.parse(json).flow.runInBackground).toBe(true)
    expect(migrateDocument(JSON.parse(json)).flow.runInBackground).toBe(true)
    const imported = flows.importFlow(json)
    expect(imported?.runInBackground).toBe(true)

    const plain = flows.createFlow('Plain')
    expect('runInBackground' in JSON.parse(flows.exportFlow(plain.id)).flow).toBe(false)
  })

  it('holds the engine awake only while that flow plays', async () => {
    const flows = useFlowsStore()
    const runtime = useRuntimeStore()
    const engine = getExecutionEngine()
    mount(defineComponent({ setup: () => { useExecutionEngine(); return () => null } }))
    const f = flows.createFlow('Install')
    flows.setActiveFlow?.(f.id)
    const reasons = () => engine.getKeepAwakeReasons().filter((r) => r.startsWith('flow:'))

    flows.setRunInBackground(f.id, true)
    await nextTick()
    expect(reasons()).toEqual([]) // stopped: nothing to hold

    runtime.start()
    await nextTick()
    expect(reasons()).toEqual(['flow: keep running when hidden'])

    flows.setRunInBackground(f.id, false)
    await nextTick()
    expect(reasons()).toEqual([])

    flows.setRunInBackground(f.id, true)
    await nextTick()
    runtime.stop()
    await nextTick()
    expect(reasons()).toEqual([])
  })
})
