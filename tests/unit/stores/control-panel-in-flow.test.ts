import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useControlPanelStore } from '@/stores/controlPanel'

/**
 * E4 (a): exposed controls and Control Panel tile layouts belong to the flow, not the browser.
 * Each flow saves its own share; files carry it; the old localStorage copy is imported once.
 */
beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

function twoFlows() {
  const flows = useFlowsStore()
  const a = flows.createFlow('A')
  const na = flows.addNode('constant', { x: 0, y: 0 })!
  const b = flows.createFlow('B')
  const nb = flows.addNode('constant', { x: 0, y: 0 })!
  return { flows, a, na, b, nb }
}

describe('Control Panel saved in flows', () => {
  it('splits exposed controls and tiles by the flow that holds each node', () => {
    const { a, na, b, nb } = twoFlows()
    const ui = useControlPanelStore()
    ui.exposeControl(na.id, 'value', 'A value')
    ui.updateControlLayout(`${na.id}:value`, { x: 1, y: 2, w: 3, h: 2 })
    ui.updateControlLayout(nb.id, { x: 5, y: 0, w: 4, h: 3 })
    expect(a.controlPanel).toEqual({
      exposed: [expect.objectContaining({ nodeId: na.id, controlId: 'value', label: 'A value' })],
      layout: [expect.objectContaining({ nodeId: `${na.id}:value`, x: 1, y: 2 })],
    })
    expect(b.controlPanel).toEqual({ exposed: [], layout: [expect.objectContaining({ nodeId: nb.id, x: 5 })] })
    ui.unexposeControl(na.id, 'value')
    ui.removeControlLayout(`${na.id}:value`)
    expect(a.controlPanel).toBeUndefined() // empty → omitted
  })

  it('travels in an exported .latch file and comes back with the import', () => {
    const { flows, a, na } = twoFlows()
    const ui = useControlPanelStore()
    ui.exposeControl(na.id, 'value', 'Gain')
    ui.updateControlLayout(`${na.id}:value`, { x: 2, y: 1, w: 3, h: 2 })
    const json = flows.exportFlow(a.id)
    expect(JSON.parse(json).flow.controlPanel.exposed[0]).toMatchObject({ nodeId: na.id, label: 'Gain' })

    setActivePinia(createPinia())
    const flows2 = useFlowsStore()
    const ui2 = useControlPanelStore()
    const imported = flows2.importFlow(json)!
    ui2.syncControlPanelFromFlows()
    expect(imported.controlPanel?.exposed[0]).toMatchObject({ nodeId: na.id, label: 'Gain' })
    expect(ui2.isControlExposed(na.id, 'value')).toBe(true)
    expect(ui2.controlPanelLayout.find(l => l.nodeId === `${na.id}:value`)).toMatchObject({ x: 2, y: 1 })
  })

  it('drops malformed panel entries from a file', () => {
    const { flows, a } = twoFlows()
    const doc = JSON.parse(flows.exportFlow(a.id))
    doc.flow.controlPanel = { exposed: [{ id: 1 }, 'x'], layout: [{ nodeId: 'n', x: 0, y: 0, w: 1, h: 1 }, { nodeId: 'bad' }] }
    const imported = flows.importFlow(JSON.stringify(doc))!
    expect(imported.controlPanel).toEqual({ exposed: [], layout: [{ nodeId: 'n', x: 0, y: 0, w: 1, h: 1 }] })
  })

  it('imports the old browser-global localStorage entries once, into the right flows', () => {
    const { a, na, b, nb } = twoFlows()
    localStorage.setItem('clasp-exposed-controls', JSON.stringify([
      { id: `${na.id}:value`, nodeId: na.id, controlId: 'value', label: 'Old', group: 'default', order: 0, size: 'medium' },
    ]))
    localStorage.setItem('latch-control-layout', JSON.stringify([{ nodeId: nb.id, x: 3, y: 3, w: 2, h: 2 }]))
    const ui = useControlPanelStore()
    expect(ui.syncControlPanelFromFlows()).toEqual({ importedLegacy: true })
    expect(a.controlPanel?.exposed[0]).toMatchObject({ label: 'Old' })
    expect(b.controlPanel?.layout[0]).toMatchObject({ nodeId: nb.id, x: 3 })
    expect(a.dirty && b.dirty).toBe(true) // both flows need saving, not only the active one
    expect(localStorage.getItem('latch-control-panel-in-flows')).toBeNull() // not until saved

    // Once the flows are saved and the import marked, a second sync doesn't import again.
    ui.markControlPanelImported()
    ui.unexposeControl(na.id, 'value')
    ui.syncControlPanelFromFlows()
    expect(ui.isControlExposed(na.id, 'value')).toBe(false)
  })

  it('rebuilds the working set from saved flows on load', () => {
    const { a, na } = twoFlows()
    localStorage.setItem('latch-control-panel-in-flows', '1')
    a.controlPanel = {
      exposed: [{ id: `${na.id}:value`, nodeId: na.id, controlId: 'value', label: 'Saved', group: 'default', order: 0, size: 'small' }],
      layout: [],
    }
    const ui = useControlPanelStore()
    expect(ui.exposedControls).toEqual([])
    ui.syncControlPanelFromFlows()
    expect(ui.exposedControls[0]).toMatchObject({ label: 'Saved', size: 'small' })
  })
})
