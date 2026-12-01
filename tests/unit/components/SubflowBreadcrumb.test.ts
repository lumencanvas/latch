import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
// Stores before the .vue file (see BaseNode.test.ts: circular markRaw import order).
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import SubflowBreadcrumb from '@/components/canvas/SubflowBreadcrumb.vue'

let flows: ReturnType<typeof useFlowsStore>
let main: string
let outer: string
let inner: string
beforeEach(() => {
  setActivePinia(createPinia())
  flows = useFlowsStore()
  main = flows.createFlow('Main').id
  outer = flows.createSubflow('Outer').id
  inner = flows.createSubflow('Inner').id
  flows.setActiveFlow(main)
})

describe('subflow navigation', () => {
  it('steps in and back out along the path; any other switch starts over', () => {
    expect(flows.enterSubflow(outer)).toBe(true)
    expect(flows.enterSubflow(inner)).toBe(true)
    expect([flows.activeFlowId, flows.editStack]).toEqual([inner, [main, outer]])
    flows.exitSubflow()
    expect([flows.activeFlowId, flows.editStack]).toEqual([outer, [main]])
    flows.enterSubflow(inner)
    flows.exitSubflow(0) // straight back to Main
    expect([flows.activeFlowId, flows.editStack]).toEqual([main, []])
    flows.enterSubflow(outer)
    flows.setActiveFlow(main) // a tab click
    expect(flows.editStack).toEqual([])
    expect(flows.enterSubflow(main)).toBe(false) // not a subflow
  })

  it('a subflow opened from the library goes back to the first open flow', () => {
    flows.setActiveFlow(inner)
    flows.exitSubflow()
    expect(flows.activeFlowId).toBe(main)
  })

  it('the breadcrumb shows the path, steps out on click and on Esc (only with nothing selected)', async () => {
    flows.enterSubflow(outer)
    flows.enterSubflow(inner)
    const w = mount(SubflowBreadcrumb, { attachTo: document.body })
    expect(w.text()).toContain('Main')
    expect(w.find('[aria-current="page"]').text()).toBe('Inner')
    await w.findAll('button.crumb')[1].trigger('click') // Outer
    expect(flows.activeFlowId).toBe(outer)

    useUIStore().selectNodes(['x'])
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(flows.activeFlowId).toBe(outer) // Esc clears the selection first
    useUIStore().clearSelection()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(flows.activeFlowId).toBe(main)
    await w.vm.$nextTick()
    expect(w.find('nav').exists()).toBe(false) // a main flow: no breadcrumb
    w.unmount()
  })
})
