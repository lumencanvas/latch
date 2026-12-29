/** The Shader and Function editors, closed with changes: nothing written is lost without being asked about. */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'

vi.mock('@/services/visual/ThreeShaderRenderer', () => ({
  getThreeShaderRenderer: () => ({
    compileShader: (code: string) => (code.includes('BAD') ? { error: 'syntax error' } : { material: {}, uniforms: {} }),
    isContextLost: () => true,
  }),
}))
vi.mock('@/components/editors/lazyMonacoEditor', async () => {
  const { h } = await import('vue')
  return {
    default: {
      props: ['modelValue'],
      emits: ['update:modelValue'],
      setup: (p: { modelValue: string }, { emit }: { emit: (e: string, v: string) => void }) => () =>
        h('textarea', { value: p.modelValue, onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLTextAreaElement).value) }),
    },
  }
})

import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import CodeEditorModal from '@/components/modals/CodeEditorModal.vue'
import ShaderEditorModal from '@/components/modals/ShaderEditorModal.vue'

let w: VueWrapper
let id: string
const area = () => document.querySelector<HTMLTextAreaElement>('textarea')!
const question = () => document.querySelector<HTMLElement>('[role="alertdialog"]')
const isOpen = () => useUIStore().codeEditorOpen || useUIStore().shaderEditorOpen
const saved = () => useFlowsStore().activeFlow!.nodes.find((n) => n.id === id)!.data!.code
async function answer(name: string) {
  const button = [...question()!.querySelectorAll('button')].find((b) => b.textContent!.trim() === name)!
  if (!button.disabled) button.click()
  await flushPromises()
}
async function escape() {
  const at = document.activeElement === document.body ? area() : document.activeElement!
  at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await flushPromises()
}

describe.each([['shader', ShaderEditorModal], ['function', CodeEditorModal]] as const)('the %s editor', (type, modal) => {
  async function open(): Promise<void> {
    if (type === 'shader') useUIStore().openShaderEditor(id)
    else useUIStore().openCodeEditor(id)
    await flushPromises()
  }
  async function write(code: string): Promise<void> {
    area().focus()
    area().value = code
    area().dispatchEvent(new Event('input'))
    await flushPromises()
  }

  beforeEach(async () => {
    setActivePinia(createPinia())
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const flows = useFlowsStore()
    flows.createFlow('Mine')
    id = flows.addNode(type, { x: 0, y: 0 }, { code: 'old' })!.id
    w = mount(modal, { attachTo: document.body })
    await open()
  })
  afterEach(() => { w.unmount(); vi.restoreAllMocks() })

  it('closes without asking when nothing changed', async () => {
    await escape()
    expect(isOpen()).toBe(false)
  })

  it('asks on Escape, and on another goes back to the code with the changes kept', async () => {
    await write('new')
    await escape()
    expect(question()).not.toBeNull()
    await escape()
    expect(question()).toBeNull()
    expect(isOpen()).toBe(true)
    expect(area().value).toBe('new')
    expect(document.activeElement).toBe(area())
  })

  it('saves and closes', async () => {
    await write('new')
    await escape()
    await answer('Save')
    expect(isOpen()).toBe(false)
    expect(saved()).toBe('new')
  })

  it('discards when told to, and opens again with what was saved', async () => {
    await write('new')
    await escape()
    await answer('Discard')
    expect(isOpen()).toBe(false)
    expect(saved()).toBe('old')
    await open()
    expect(area().value).toBe('old')
  })
})

it("doesn't save a shader with an error, even one just typed", async () => {
  setActivePinia(createPinia())
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const flows = useFlowsStore()
  flows.createFlow('Mine')
  id = flows.addNode('shader', { x: 0, y: 0 }, { code: 'old' })!.id
  w = mount(ShaderEditorModal, { attachTo: document.body })
  useUIStore().openShaderEditor(id)
  await flushPromises()
  area().value = 'BAD'
  area().dispatchEvent(new Event('input'))
  await escape()
  await answer('Save')
  expect(question()).not.toBeNull()
  expect(saved()).toBe('old')
  w.unmount()
  vi.restoreAllMocks()
})
