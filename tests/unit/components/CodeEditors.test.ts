/** The windows a Function's and a Shader's code is written in: what's saved, what isn't, and what's asked. */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'

const gpu = vi.hoisted(() => ({
  compiled: [] as Array<{ code: string; vertex?: string; shadertoy: boolean; disposed: boolean }>,
  drawn: [] as Array<{ code: string; uniforms: Array<{ name: string; value: unknown }> }>,
}))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({
  getThreeShaderRenderer: () => ({
    compileShader(code: string, vertex: string | undefined, shadertoy: boolean) {
      if (code.includes('BAD')) return { error: "ERROR: 0:1: 'BAD' : syntax error" }
      const made = { code, vertex, shadertoy, disposed: false }
      gpu.compiled.push(made)
      return { code, material: { dispose: () => { made.disposed = true } }, uniforms: {} }
    },
    isContextLost: () => false,
    setTime() {},
    renderToScreen: (shader: { code: string }, uniforms: []) => gpu.drawn.push({ code: shader.code, uniforms }),
    getCanvas: () => document.createElement('canvas'),
  }),
}))
vi.mock('@/components/editors/lazyMonacoEditor', async () => {
  const { h } = await import('vue')
  return {
    default: {
      props: ['modelValue', 'language', 'label', 'autofocus'],
      emits: ['update:modelValue'],
      setup: (p: { modelValue: string; label: string }, { emit }: { emit: (e: string, v: string) => void }) => () =>
        h('textarea', { value: p.modelValue, 'aria-label': p.label, onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLTextAreaElement).value) }),
    },
  }
})

import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { useFlowHistory } from '@/composables/useFlowHistory'
import functionNode from '@/registry/code/function/node'
import shaderNode from '@/registry/visual/shader/node'
import CodeEditorModal from '@/components/modals/CodeEditorModal.vue'
import ShaderEditorModal from '@/components/modals/ShaderEditorModal.vue'

const MAIN = 'void mainImage(out vec4 fragColor, in vec2 fragCoord) { fragColor = vec4(1.0); }'

let w: VueWrapper
let id: string
beforeEach(() => {
  setActivePinia(createPinia())
  gpu.compiled.length = gpu.drawn.length = 0
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {} } as never)
})
afterEach(() => { w.unmount(); vi.restoreAllMocks() })

async function open(type: 'function' | 'shader', data: Record<string, unknown>) {
  const flows = useFlowsStore()
  const definition = (type === 'shader' ? shaderNode : functionNode).definition
  useNodesStore().register(definition)
  flows.createFlow('Mine')
  id = flows.addNode(type, { x: 0, y: 0 }, { ...data, label: 'My node' })!.id
  w = mount(type === 'shader' ? ShaderEditorModal : CodeEditorModal, { attachTo: document.body })
  if (type === 'shader') useUIStore().openShaderEditor(id)
  else useUIStore().openCodeEditor(id)
  await flushPromises()
  await vi.dynamicImportSettled() // the Shader editor's preview
  await flushPromises()
}
const isOpen = () => useUIStore().codeEditorOpen || useUIStore().shaderEditorOpen
const saved = () => useFlowsStore().activeFlow!.nodes.find((n) => n.id === id)!.data as Record<string, unknown>
const area = () => document.querySelector<HTMLTextAreaElement>('textarea')!
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].filter((b) => (b.getAttribute('aria-label') ?? b.textContent!.trim()) === name).at(-1)
const question = () => document.querySelector('[role="alertdialog"]')
async function write(code: string) {
  area().value = code
  area().dispatchEvent(new Event('input'))
  await flushPromises()
}
async function click(name: string) {
  button(name)!.click()
  await flushPromises()
}
async function press(key: string, more: KeyboardEventInit = {}) {
  area().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }))
  await flushPromises()
}

describe('the Function editor', () => {
  it('saves as one edit that can be undone, and closes', async () => {
    await open('function', { code: 'return 1' })
    expect(area().value).toBe('return 1')
    expect(button('Save')!.disabled).toBe(true)
    await write('return 2')
    await click('Save & close')
    expect(saved().code).toBe('return 2')
    expect(isOpen()).toBe(false)
    useFlowHistory().undo()
    expect(saved().code).toBe('return 1')
  })

  it('⌘S saves and stays', async () => {
    await open('function', { code: 'return 1' })
    await write('return 2')
    await press('s', { metaKey: true })
    expect(saved().code).toBe('return 2')
    expect(isOpen()).toBe(true)
    await press('Escape')
    expect(isOpen()).toBe(false)
  })

  it.each(['Escape', '×', 'outside'])('asks before changes are lost (%s)', async (how) => {
    await open('function', { code: 'return 1' })
    await write('return 2')
    const close = async () => {
      if (how === 'Escape') await press('Escape')
      else if (how === '×') await click('Close the editor')
      else { document.querySelector<HTMLElement>('[role="dialog"]')!.parentElement!.click(); await flushPromises() }
    }
    await close()
    expect(question()).not.toBeNull()
    expect(document.activeElement!.textContent!.trim()).toBe('Keep editing')
    await click('Keep editing')
    expect(question()).toBeNull()
    expect(area().value).toBe('return 2')
    await close()
    await click('Discard')
    expect(isOpen()).toBe(false)
    expect(saved().code).toBe('return 1')
  })

  it('saves from the question', async () => {
    await open('function', { code: 'return 1' })
    await write('return 2')
    await press('Escape')
    await click('Save')
    expect(isOpen()).toBe(false)
    expect(saved().code).toBe('return 2')
  })

  it('starts again from what is saved', async () => {
    await open('function', { code: 'return 1' })
    await write('return 2')
    await press('Escape')
    await click('Discard')
    useUIStore().openCodeEditor(id)
    await flushPromises()
    expect(area().value).toBe('return 1')
    await write('return 3')
    await click('Revert')
    expect(area().value).toBe('return 1')
    expect(button('Revert')).toBeUndefined()
  })
})

describe('the Shader editor', () => {
  it('gives the node a port and a control for each uniform', async () => {
    await open('shader', { code: MAIN })
    await write(`uniform float u_speed;\nuniform sampler2D u_image;\n${MAIN}`)
    await click('Save')
    expect((saved()._dynamicInputs as Array<{ id: string }>).map((p) => p.id)).toEqual(['u_speed', 'u_image'])
    expect((saved()._dynamicControls as Array<{ id: string }>).map((c) => c.id)).toContain('u_speed')
    expect(isOpen()).toBe(true)
  })

  it("keeps a preset's own ranges", async () => {
    const { getPresetById, injectUniformDeclarations } = await import('@/services/visual/ShaderPresets')
    const plasma = getPresetById('plasma')!
    const own = plasma.uniforms.find((u) => u.type === 'float' && u.max !== undefined)!
    await open('shader', { preset: 'plasma', code: injectUniformDeclarations(plasma.fragmentCode, plasma.uniforms) })
    await write(`${area().value}\n// mine`)
    await click('Save')
    const control = (saved()._dynamicControls as Array<{ id: string; default: unknown; props: { max: number } }>).find((c) => c.id === own.name)!
    expect(control.props.max).toBe(own.max)
    expect(control.default).toBe(own.default)
  })

  it("won't save what doesn't compile, even before the preview has looked", async () => {
    await open('shader', { code: MAIN })
    await write('BAD')
    expect(button('Save')!.disabled).toBe(false)
    await click('Save & close')
    expect(isOpen()).toBe(true)
    expect(saved().code).toBe(MAIN)
    expect(document.body.textContent).toContain("'BAD' : syntax error")
    expect(button('Save')!.disabled).toBe(true)
    await press('Escape')
    expect(question()!.textContent).toContain('has an error')
    await click('Discard')
    expect(saved().code).toBe(MAIN)
  })

  it('previews it as the node runs it, with what its controls hold', async () => {
    const code = `uniform float u_speed;\nuniform vec4 u_tint;\n${MAIN}`
    await open('shader', { code, vertexCode: 'void main() {}', shadertoy: false, u_speed: 3, u_tint: '#ff0000' })
    expect(gpu.compiled.at(-1)).toMatchObject({ vertex: 'void main() {}', shadertoy: false })
    await vi.waitFor(() => expect(gpu.drawn.length).toBeGreaterThan(0))
    const drawn = Object.fromEntries(gpu.drawn.at(-1)!.uniforms.map((u) => [u.name, u.value]))
    expect(drawn.u_speed).toBe(3)
    expect((drawn.u_tint as number[]).slice(0, 3)).toEqual([1, 0, 0])
  })

  it('frees what it compiled', async () => {
    await open('shader', { code: MAIN })
    await write(`${MAIN}\n// more`)
    await vi.waitFor(() => expect(gpu.compiled.length).toBe(2))
    expect(gpu.compiled[0].disposed).toBe(true)
    await press('Escape')
    await click('Discard')
    expect(gpu.compiled.every((c) => c.disposed)).toBe(true)
  })
})
