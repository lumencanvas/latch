/**
 * The standalone player's page (roadmap decision 8′): storage fails closed until scoped, nothing
 * runs before Start, and the Control Panel shows without a way into an editor.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { useRuntimeStore } from '@/stores/runtime'

const engine = vi.hoisted(() => ({ start: vi.fn(async () => {}), stop: vi.fn(), pause: vi.fn(), resume: vi.fn(), toggle: vi.fn() }))
vi.mock('@/composables/useExecutionEngine', () => ({ useExecutionEngine: () => engine }))
vi.mock('@/registry', () => ({ initializeNodeRegistry: () => {} }))

import ControlPanelView from '@/views/ControlPanelView.vue'
import PlayerApp from '@/player/PlayerApp.vue'

vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })

const def = (over: Partial<NodeDefinition>) => ({
  id: 'x', name: 'X', version: '1', category: 'inputs', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [], controls: [], ...over,
}) as unknown as NodeDefinition

function register(): void {
  const nodes = useNodesStore()
  nodes.register(def({ id: 'webcam', name: 'Webcam', requires: ['camera'] } as Partial<NodeDefinition>))
  nodes.register(def({ id: 'main-output', name: 'Main Output' }))
}

const flowJson = JSON.stringify({
  format: 'latch-flow', formatVersion: 2,
  flow: { id: 'show', name: 'Night Garden', kind: 'main', description: 'Flowers that follow you.', nodes: [
    { id: 'cam', type: 'webcam', version: 1, controls: {} },
    { id: 'out', type: 'main-output', version: 1, controls: {} },
  ], edges: [] },
  layout: { nodes: {} },
})

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  useUIStore()
  useRuntimeStore()
  engine.start.mockClear()
})

const setPath = (path: string) => (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(location.origin + path)

describe('player storage', () => {
  afterEach(() => {
    setPath('/')
    vi.resetModules()
  })

  it("can't open any database on the player page until scoped to its flow", async () => {
    setPath('/play#1.abc')
    vi.resetModules()
    await expect(import('@/services/database')).rejects.toThrow(/before it was scoped/)
  })

  it("once scoped, opens the flow's own database, never the library", async () => {
    setPath('/play#1.abc')
    vi.resetModules()
    const scope = await import('@/services/storageScope')
    scope.scopeStorageToFlow('00112233445566778899aabbccddeeff')
    const { db } = await import('@/services/database')
    expect(db.name).toBe('latch-play-00112233445566778899aabbccddeeff')
  })
})

describe('PlayerApp', () => {
  it('shows the flow and what it can reach; nothing runs until Start', async () => {
    register()
    const w = mount(PlayerApp, { props: { json: flowJson }, attachTo: document.body, global: { stubs: { ControlPanelView: { template: '<div class="cp-stub" />' } } } })
    await flushPromises()
    expect(w.get('h1').text()).toBe('Night Garden')
    expect(w.text()).toContain('Flowers that follow you.')
    expect(w.get('.reach').text()).toContain('Access your camera or microphone')
    expect(engine.start).not.toHaveBeenCalled()
    expect(useFlowsStore().flows).toHaveLength(0)

    await w.get('.start-btn').trigger('click')
    await flushPromises()
    expect(engine.start).toHaveBeenCalledTimes(1)
    expect(useFlowsStore().activeFlow?.name).toBe('Night Garden')
    expect(useUIStore().performOutputId).toBe('out')
    expect(w.find('.cp-stub').exists()).toBe(true)
    w.unmount()
  })

  it('says why a link that holds no flow cannot play, with no Start', async () => {
    const w = mount(PlayerApp, { props: { json: '{"hello":1}' }, global: { stubs: { ControlPanelView: true } } })
    await flushPromises()
    expect(w.get('[role="alert"]').text()).toMatch(/doesn't hold a LATCH flow/)
    expect(w.find('.start-btn').exists()).toBe(false)
    w.unmount()
  })
})

describe('Control Panel in the player', () => {
  it('has no layout editing or way back to an editor, and needs no router', async () => {
    register()
    const flows = useFlowsStore()
    flows.createFlow('Panel')
    flows.addNode('main-output', { x: 0, y: 0 }, {})
    const w = mount(ControlPanelView, { props: { player: true }, attachTo: document.body })
    await flushPromises()
    expect(w.text()).not.toContain('Back to Editor')
    expect(w.text()).not.toContain('Edit Layout')
    expect(w.find('.scenes-bar').exists()).toBe(false) // no scenes: nothing to recall
    flows.activeFlow!.scenes = [{ id: 's1', name: 'Calm', values: {} }]
    await flushPromises()
    expect(w.find('.scene-btn').text()).toBe('Calm') // recalled, not made or deleted, here
    expect(w.find('.scene-save').exists()).toBe(false)
    expect(w.find('.scene-delete').exists()).toBe(false)
    w.unmount()
  })

  it('in perform mode offers Fullscreen and keeps the output on Escape', async () => {
    register()
    const flows = useFlowsStore()
    flows.createFlow('Panel')
    const out = flows.addNode('main-output', { x: 0, y: 0 }, {})!
    useUIStore().startPerform(out.id)
    const w = mount(ControlPanelView, { props: { player: true }, attachTo: document.body })
    await flushPromises()
    expect(w.find('.perform-fullscreen').exists()).toBe(true)
    expect(w.find('.perform-hint').exists()).toBe(false)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(useUIStore().performOutputId).toBe(out.id)
    w.unmount()
  })
})
