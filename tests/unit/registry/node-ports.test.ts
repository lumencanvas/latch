import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { initializeNodeRegistry } from '@/registry'
import { CUSTOM_NODE_TYPE_IDS, nodeTypes } from '@/registry/components'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'

/**
 * A node with a face of its own draws every port its definition declares, or that port can't be wired
 * by hand (the MediaPipe nodes had some that couldn't), and each port has a name.
 */
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
const Handle = { name: 'Handle', props: ['id', 'type', 'position'], template: '<i class="handle" :data-port="`${type}:${id}`" />' }

/** Its ports depend on something else: how many players the core supports, how many points it plots. */
const FEWER = new Map([['emulator', ['target:controller2', 'target:controller3']]])

function face(type: string) {
  return mount(nodeTypes[type] as never, {
    props: {
      id: 'n', type, data: { nodeType: type }, selected: false, connectable: true, position: { x: 0, y: 0 },
      dimensions: { width: 1, height: 1 }, dragging: false, resizing: false, zIndex: 0, events: {},
    } as never,
    global: { stubs: { Handle } },
  })
}

describe('nodes with faces of their own', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    initializeNodeRegistry()
    useFlowsStore().createFlow('Faces')
  })

  it.each(CUSTOM_NODE_TYPE_IDS)('%s draws every port, named', (type) => {
    const definition = useNodesStore().getDefinition(type)!
    const w = face(type)
    const handles = w.findAll('.handle')
    const declared = [...definition.inputs.map((p) => `target:${p.id}`), ...definition.outputs.map((p) => `source:${p.id}`)]
    const drawn = handles.map((h) => h.attributes('data-port'))
    expect(declared.filter((p) => !drawn.includes(p))).toEqual(FEWER.get(type) ?? [])
    expect(handles.filter((h) => !h.attributes('aria-label')).map((h) => h.attributes('data-port'))).toEqual([])
    w.unmount()
  })

  it('glow at the end of a wire being made, and show live values, as any node does', async () => {
    const w = face('keyboard')
    const ui = useUIStore()
    ui.setWireDraft({ sourceId: 'n', sourceHandle: 'gate', targetId: null, targetHandle: null } as never)
    ui.showPortValues = true
    useRuntimeStore().status = 'running'
    useRuntimeStore().updateNodeMetrics('n', { outputValues: { note: 60 } })
    await w.vm.$nextTick()
    expect(w.findAll('.wire-source-handle').map((h) => h.attributes('data-port'))).toEqual(['source:gate'])
    expect(w.findAll('.port-value').map((v) => v.text())).toEqual(['60', '—', '—', '—'])
    w.unmount()
  })
})
