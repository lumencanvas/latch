/**
 * Every node's ports come from NodePorts: all that its definition declares, so none can be left
 * unwireable (Face's yaw, pitch and roll, the Audio Classifier's Scores were). The few faces that
 * place their own say the same of each as the definition does.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { globSync, readFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { mount } from '@vue/test-utils'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'
import NodePorts from '@/components/nodes/NodePorts.vue'
import { nodeTitle } from '@/components/nodes/nodeFace'

const definition = (id: string) => allNodes.find((d) => d.id === id)!

beforeEach(() => {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
})

const ports = (props: Partial<InstanceType<typeof NodePorts>['$props']>) =>
  mount(NodePorts, { props: { nodeId: 'n', ...props }, global: { stubs: { Handle: true } } })

const shown = (w: ReturnType<typeof ports>) => w.findAll('handle-stub').map((h) => [h.attributes('type'), h.attributes('id')])

describe('NodePorts', () => {
  it.each(['mediapipe-audio', 'mediapipe-face', 'function', 'monitor'])('draws every port %s declares', (id) => {
    const def = definition(id)
    expect(shown(ports({ nodeType: id }))).toEqual([
      ...def.inputs.map((p) => ['target', p.id]),
      ...def.outputs.map((p) => ['source', p.id]),
    ])
  })

  it('draws the ports it is given over its type\'s', () => {
    const x1 = { id: 'x1', type: 'number', label: 'X2' }
    expect(shown(ports({ nodeType: 'graph', inputs: [x1], outputs: [] }))).toEqual([['target', 'x1']])
  })

  it('names them all while the node is selected, and none otherwise', () => {
    const count = (selected: boolean) => ports({ nodeType: 'function', selected }).findAll('.port-label.visible').length
    expect([count(false), count(true)]).toEqual([0, 6])
  })
})

describe('a face that places its own ports', () => {
  it('has each its definition declares, as declared', () => {
    const wrong: string[] = []
    let faces = 0
    for (const file of globSync('src/renderer/registry/*/*/*.vue')) {
      const def = definition(basename(dirname(file)))
      const own = [...readFileSync(file, 'utf8').matchAll(/<PortHandle\b(.*?)\/>/gs)].map((m) => m[1])
      if (!def || !own.length) continue
      faces++
      const said = new Set(own.map((h) => `${/side="(\w+)"/.exec(h)?.[1]} ${/:port="(.*?)"/s.exec(h)?.[1]}`))
      const declared = new Set((['input', 'output'] as const).flatMap((side) =>
        def[`${side}s`].map((p) => `${side} { id: '${p.id}', type: '${p.type}', label: '${p.label}' }`)))
      for (const p of declared) if (!said.has(p)) wrong.push(`${def.id} lacks ${p}`)
      for (const p of said) if (!declared.has(p)) wrong.push(`${def.id} has ${p}`)
    }
    expect(wrong).toEqual([])
    expect(faces).toBeGreaterThan(0)
  })
})

describe('nodeTitle', () => {
  it('is the label a node was given, else its type\'s name', () => {
    expect([{ label: 'Left hand' }, { label: '  ' }, {}, undefined].map((d) => nodeTitle(d, 'knob'))).toEqual(['Left hand', 'Knob', 'Knob', 'Knob'])
  })

  it('is what every face with a header shows, and lets be changed (NodeTitle)', () => {
    const own = globSync('src/renderer/registry/*/*/*.vue').filter((f) => {
      const face = readFileSync(f, 'utf8')
      return face.includes('class="node-header"') && !/<NodeTitle\s[^>]*:label="(nodeTitle\(|title")/.test(face)
    })
    expect(own).toEqual([])
  })
})
