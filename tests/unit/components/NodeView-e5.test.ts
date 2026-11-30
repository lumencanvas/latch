import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import { useRuntimeStore } from '@/stores/runtime'
import type { NodeDefinition, UISchema } from '@/stores/nodes'
import NodeView from '@/components/controls/NodeView.vue'
import GradientEditor from '@/components/controls/GradientEditor.vue'
import CurveEditor from '@/components/controls/CurveEditor.vue'
import { registerNodeActions, runNodeAction, getNodeActionIds } from '@/engine/nodeActions'
import { evaluateCurve, normalizeCurve } from '@/utils/curve'

/** E5: button (node actions), gradient, curve and image widgets. */

function def(ui: UISchema, id = 'e5-node'): NodeDefinition {
  return {
    id, name: 'E5', version: '1.0.0', category: 'data', description: '', icon: 'box', platforms: ['web', 'electron'],
    inputs: [], outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
    controls: [
      { id: 'colors', type: 'gradient', label: 'Colors', default: ['#000000', '#ffffff'] },
      { id: 'shape', type: 'curve', label: 'Shape', default: [[0, 0], [1, 1]] },
      { id: 'url', type: 'text', label: 'URL', default: '' },
    ],
    ui,
  }
}
const mountView = (ui: UISchema, values: Record<string, unknown> = {}, id?: string) =>
  mount(NodeView, {
    props: { nodeId: 'n1', definition: def(ui, id), values, surface: 'panel' },
    global: { stubs: { TexturePreview: true } },
  })

beforeEach(() => {
  setActivePinia(createPinia())
  useRuntimeStore()
})

describe('node actions', () => {
  it('runs synchronously up to the first await, and reports errors and unknown actions', async () => {
    const order: string[] = []
    registerNodeActions('act-node', {
      pick: async (nodeId) => { order.push(`call:${nodeId}`); await null; order.push('after-await') },
      boom: () => { throw new Error('denied') },
    })
    expect(getNodeActionIds('act-node')).toEqual(['pick', 'boom'])
    const p = runNodeAction('act-node', 'pick', 'n7')
    expect(order).toEqual(['call:n7']) // ran in the caller's task
    await p
    expect(order).toEqual(['call:n7', 'after-await'])
    await expect(runNodeAction('act-node', 'boom', 'n7')).rejects.toThrow('denied')
    await expect(runNodeAction('act-node', 'nope', 'n7')).rejects.toThrow(/No action "nope"/)
  })
})

describe('button widget', () => {
  it('calls the node action inside the click, shows busy, then an error if it fails', async () => {
    let resolve!: () => void
    let rejectNext = false
    const pick = vi.fn((_id: string, _controls?: Readonly<Record<string, unknown>>) => {
      if (rejectNext) return Promise.reject(new Error('Permission denied'))
      return new Promise<void>((r) => { resolve = r })
    })
    registerNodeActions('btn-node', { pick })
    const w = mountView({ rows: [{ widgets: [{ type: 'button', bind: 'pick', label: 'Pick screen' }] }] }, { url: 'x' }, 'btn-node')
    const btn = w.get('button.nv-button')
    expect(btn.text()).toBe('Pick screen')
    expect(w.find('label.nv-label').exists()).toBe(false) // the label is the button's text

    btn.element.dispatchEvent(new MouseEvent('click'))
    expect(pick).toHaveBeenCalledWith('n1', { url: 'x' }) // synchronously, within the click, with the node's values
    await w.vm.$nextTick()
    expect(btn.attributes('disabled')).toBeDefined()
    resolve()
    await flushPromises()
    expect(btn.attributes('disabled')).toBeUndefined()

    rejectNext = true
    await btn.trigger('click')
    await flushPromises()
    expect(w.get('[role="alert"]').text()).toBe('Permission denied')
  })
})

describe('button message', () => {
  it('shows the message an action returns, and clears it on the next click', async () => {
    let msg = 'Motion allowed'
    registerNodeActions('msg-node', { go: async () => msg })
    const w = mountView({ rows: [{ widgets: [{ type: 'button', bind: 'go', label: 'Go' }] }] }, {}, 'msg-node')
    await w.get('button.nv-button').trigger('click')
    await flushPromises()
    expect(w.get('[role="status"]').text()).toBe('Motion allowed')
    msg = ''
    await w.get('button.nv-button').trigger('click')
    await flushPromises()
    expect(w.find('[role="status"]').exists()).toBe(false)
  })
})

describe('button rows', () => {
  it('lay several buttons side by side with one message line for the last one clicked', async () => {
    registerNodeActions('row-node', { a: async () => 'A done', b: async () => { throw new Error('B failed') } })
    const w = mountView({ rows: [{ widgets: [{ type: 'button', bind: 'a', label: 'A' }, { type: 'button', bind: 'b', label: 'B' }] }] }, {}, 'row-node')
    expect(w.get('.nv-row').classes()).toContain('nv-button-row')
    const [a, b] = w.findAll('button.nv-button')
    await a.trigger('click')
    await flushPromises()
    expect(w.findAll('[role="status"]').map((x) => x.text())).toEqual(['A done'])
    await b.trigger('click')
    await flushPromises()
    expect(w.find('[role="status"]').exists()).toBe(false)
    expect(w.get('[role="alert"]').text()).toBe('B failed')
  })
})

describe('gradient and curve widgets', () => {
  it('edit their controls through the shared editors', async () => {
    const w = mountView({ rows: [{ widgets: [{ type: 'gradient', bind: 'colors' }, { type: 'curve', bind: 'shape' }] }] }, { colors: ['#ff0000', '#0000ff'] })
    const grad = w.findComponent(GradientEditor)
    expect(grad.props('modelValue')).toEqual(['#ff0000', '#0000ff'])
    await w.get('button[aria-label="Add a colour to Colors"]').trigger('click')
    expect(w.emitted('update')?.at(-1)).toEqual(['colors', ['#ff0000', '#0000ff', '#0000ff']])

    expect(w.findComponent(CurveEditor).exists()).toBe(true)
    const points = w.findAll('circle.ce-point')
    expect(points).toHaveLength(2)
    await points[1].trigger('keydown', { key: 'ArrowDown', shiftKey: true })
    expect(w.emitted('update')?.at(-1)).toEqual(['shape', [[0, 0], [1, 0.9]]])
  })

  it('gradient keeps at least two colours and curve ends stay pinned', async () => {
    const g = mount(GradientEditor, { props: { modelValue: ['#000000', '#ffffff'] } })
    expect(g.findAll('button[aria-label^="Remove colour"]')).toHaveLength(0)
    const c = mount(CurveEditor, { props: { modelValue: [[0, 0], [0.5, 0.5], [1, 1]] } })
    await c.findAll('circle.ce-point')[0].trigger('keydown', { key: 'ArrowRight' })
    expect(c.emitted('update:modelValue')?.at(-1)).toEqual([[[0, 0], [0.5, 0.5], [1, 1]]]) // x of an end can't move
    await c.findAll('circle.ce-point')[1].trigger('keydown', { key: 'Delete' })
    expect(c.emitted('update:modelValue')?.at(-1)).toEqual([[[0, 0], [1, 1]]])
  })
})

describe('image widget', () => {
  it('shows a texture output, or a safe image URL from a control', () => {
    const out = mountView({ rows: [{ widgets: [{ type: 'image', bind: 'texture', source: 'output', props: { width: 64, height: 48 } }] }] })
    const preview = out.findComponent({ name: 'TexturePreview' })
    expect(preview.exists()).toBe(true)
    expect(preview.props()).toMatchObject({ nodeId: 'n1', portId: 'texture', width: 64, height: 48 })

    const ok = mountView({ rows: [{ widgets: [{ type: 'image', bind: 'url', label: 'Logo' }] }] }, { url: 'https://example.com/a.png' })
    expect(ok.get('img.nv-image').attributes()).toMatchObject({ src: 'https://example.com/a.png', alt: 'Logo' })
    const bad = mountView({ rows: [{ widgets: [{ type: 'image', bind: 'url' }] }] }, { url: 'javascript:alert(1)' })
    expect(bad.find('img').exists()).toBe(false)
  })
})

describe('curve helper', () => {
  it('normalizes saved values and interpolates', () => {
    expect(normalizeCurve('junk')).toEqual([[0, 0], [1, 1]])
    expect(normalizeCurve([[0.2, 2], [0.8, -1], ['x', 1]])).toEqual([[0, 1], [1, 0]])
    const pts = normalizeCurve([[0, 0], [0.5, 1], [1, 0]])
    expect(evaluateCurve(pts, 0.25)).toBeCloseTo(0.5)
    expect(evaluateCurve(pts, 0.5)).toBe(1)
    expect(evaluateCurve(pts, 2)).toBe(0)
  })
})

describe('colour control', () => {
  it('shows an [r, g, b] shader colour as hex instead of black', async () => {
    const { default: ControlRenderer } = await import('@/components/controls/ControlRenderer.vue')
    const w = mount(ControlRenderer, { props: { control: { id: 'c', type: 'color', label: 'C', default: [1, 0, 0.5] }, modelValue: [1, 0, 0.5] } })
    expect((w.get('input[type="color"]').element as HTMLInputElement).value).toBe('#ff0080')
    expect(w.get('.color-value').text()).toBe('#ff0080')
  })
})
