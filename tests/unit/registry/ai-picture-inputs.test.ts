/**
 * The AI nodes that look at a picture take it the way the rest of LATCH passes pictures: as a
 * texture, so a Webcam (or any image node) wires straight in. Caption, Classify, Detect Objects
 * and VLA used to take `data`, which only a Texture to Data node in between could feed.
 */
import { describe, it, expect } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { allNodes } from '@/registry'
import { areTypesCompatible, getPortType } from '@/utils/connections'
import { useNodesStore } from '@/stores/nodes'
import { useFlowsStore } from '@/stores/flows'

const byId = new Map(allNodes.map((d) => [d.id, d]))
const PICTURE_NODES: Array<[string, string]> = [
  ['image-captioning', 'image'],
  ['image-classification', 'image'],
  ['object-detection', 'image'],
  ['vla', 'image'],
  // Already textures; kept here so the group stays one convention.
  ['depth-estimation', 'source'],
  ['segment-anything', 'source'],
  ['object-detection-yolo', 'source'],
]
const SOURCES: Array<[string, string]> = [
  ['webcam', 'texture'],
  ['webcam-snapshot', 'texture'],
  ['image-loader', 'texture'],
]

describe('AI picture inputs', () => {
  it.each(PICTURE_NODES)('%s takes a texture on %s', (nodeId, port) => {
    expect(getPortType(byId.get(nodeId), port, 'input')).toBe('texture')
  })

  it.each(SOURCES)('a %s %s output wires into every one', (sourceId, port) => {
    const from = getPortType(byId.get(sourceId), port, 'output')!
    for (const [nodeId, input] of PICTURE_NODES) {
      expect(areTypesCompatible(from, getPortType(byId.get(nodeId), input, 'input')!), `${sourceId}.${port} → ${nodeId}.${input}`).toBe(true)
    }
  })
})

describe('flows saved with the old wiring', () => {
  it('keep a Webcam Snapshot Image Data wire into VLA through export and import', () => {
    setActivePinia(createPinia())
    const nodes = useNodesStore()
    for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
    const flows = useFlowsStore()
    const flow = flows.createFlow('zz old wiring')
    flows.setActiveFlow(flow.id)
    const snap = flows.addNode('webcam-snapshot', { x: 0, y: 0 })!
    const vla = flows.addNode('vla', { x: 300, y: 0 })!
    expect(flows.addEdge(snap.id, 'imageData', vla.id, 'image')).not.toBeNull()
    const json = flows.exportFlow(flow.id)

    setActivePinia(createPinia())
    const again = useNodesStore()
    for (const d of allNodes) if (!again.getDefinition(d.id)) again.register(d)
    const imported = useFlowsStore().importFlow(json)!
    expect(imported.edges.map((e) => `${e.sourceHandle}>${e.targetHandle}`)).toEqual(['imageData>image'])
  })
})
