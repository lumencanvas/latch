/** What a running flow waits for: the AI models it's missing, offered to load, and what's loading. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'
import { allNodes } from '@/registry'
import { AI_MODELS, aiInference, type ModelInfo } from '@/services/ai/AIInference'
import { modelNeeds, reportModelNeed } from '@/services/ai/modelNeeds'
import { webLLMService } from '@/services/ai/WebLLMService'
import RuntimeStatus from '@/components/layout/RuntimeStatus.vue'

const sentiment = AI_MODELS.find((m) => m.task === 'sentiment-analysis')!
const KEY = `${sentiment.task}:${sentiment.defaultModel}`

let w: VueWrapper
let flows: ReturnType<typeof useFlowsStore>
let models: Map<string, Partial<ModelInfo>>
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((fn) => fn())
let load: ReturnType<typeof vi.spyOn>

const button = (text: string) => w.findAll('button').find((b) => (b.attributes('aria-label') ?? b.text()).startsWith(text))
async function state(info: Partial<ModelInfo> | null): Promise<void> {
  if (info) models.set(KEY, info)
  else models.delete(KEY)
  changed()
  await flushPromises()
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) nodes.register(d)
  models = new Map()
  vi.spyOn(aiInference, 'listModelInfo').mockImplementation(() => [...models] as [string, ModelInfo][])
  vi.spyOn(aiInference, 'subscribe').mockImplementation((fn) => { listeners.add(fn as () => void); return () => listeners.delete(fn as () => void) })
  vi.spyOn(webLLMService, 'listLoadStates').mockReturnValue([] as never)
  load = vi.spyOn(aiInference, 'loadModel').mockResolvedValue(undefined as never)
  modelNeeds.clear()
  flows = useFlowsStore()
  flows.createFlow('Mood')
  w = mount(RuntimeStatus)
})
afterEach(() => { w.unmount(); vi.restoreAllMocks(); vi.useRealTimers() })

describe('the models a flow is missing', () => {
  it('are offered while it runs, loaded together, and gone once they are', async () => {
    const a = flows.addNode('sentiment-analysis', { x: 0, y: 0 }, { label: 'Mood' })!
    reportModelNeed(a.id, sentiment.task, undefined)
    reportModelNeed('in-another-flow', 'depth-estimation', undefined)
    await flushPromises()
    expect(w.text()).toBe('')
    useRuntimeStore().start()
    await flushPromises()
    expect(w.get('[role="alert"]').text()).toBe("This flow needs an AI model that isn't loaded")
    expect(w.get('.node-link').text()).toBe('Mood')
    await w.get('.node-link').trigger('click')
    expect(useUIStore().focusingNodeId).toBe(a.id)
    await button('Load it')!.trigger('click')
    expect(load).toHaveBeenCalledWith(sentiment.task, sentiment.defaultModel)
    await state({ state: 'loading', progress: 10 })
    expect(w.find('[role="alert"]').exists()).toBe(false)
    await state({ state: 'ready' })
    expect(w.find('[role="alert"]').exists()).toBe(false)
  })

  it('counts the nodes that wait for one, and says why it could not load', async () => {
    for (let i = 0; i < 2; i++) reportModelNeed(flows.addNode('sentiment-analysis', { x: 0, y: 0 })!.id, sentiment.task, undefined)
    useRuntimeStore().start()
    await flushPromises()
    expect(w.get('.node-link').text()).toBe('2 nodes')
    load.mockRejectedValueOnce(new Error('no network'))
    await button('Load it')!.trigger('click')
    await flushPromises()
    expect(w.findAll('.model-error').at(-1)!.text()).toBe('no network')
  })

  it('can be left, until the flow is played again', async () => {
    reportModelNeed(flows.addNode('sentiment-analysis', { x: 0, y: 0 })!.id, sentiment.task, undefined)
    const runtime = useRuntimeStore()
    runtime.start()
    await flushPromises()
    await button('Not now')!.trigger('click')
    expect(w.find('[role="alert"]').exists()).toBe(false)
    runtime.stop()
    await flushPromises()
    runtime.start()
    await flushPromises()
    expect(w.find('[role="alert"]').exists()).toBe(true)
  })
})

describe('what is loading', () => {
  const pill = () => w.findAll('button').find((b) => b.text().startsWith('Loading'))

  it('shows after a moment, with how far it is, and leads to the node', async () => {
    const a = flows.addNode('sentiment-analysis', { x: 0, y: 0 })!
    reportModelNeed(a.id, sentiment.task, undefined)
    await state({ state: 'loading', progress: 40 })
    expect(pill()).toBeUndefined()
    vi.advanceTimersByTime(400)
    await flushPromises()
    expect(pill()!.text()).toBe('Loading 1 · 40%')
    await pill()!.trigger('click')
    expect(w.get('.item-detail').text()).toContain(`${sentiment.name} model`)
    await w.get('.pill-item').trigger('click')
    expect(useUIStore().focusingNodeId).toBe(a.id)
    await state({ state: 'ready' })
    expect(pill()).toBeUndefined()
  })

  it('has the nodes that fetch their own files, while the flow runs', async () => {
    const n = flows.addNode('mediapipe-hand', { x: 0, y: 0 }, { label: 'Hands' })!
    const runtime = useRuntimeStore()
    runtime.start()
    vi.spyOn(runtime.nodeMetrics, 'peek').mockImplementation((id) => (id === n.id ? { loading: true, progress: 0 } : undefined))
    vi.advanceTimersByTime(250)
    await flushPromises()
    vi.advanceTimersByTime(400)
    await flushPromises()
    expect(pill()!.text()).toBe('Loading 1')
    await pill()!.trigger('click')
    expect(w.get('.item-label').text()).toBe('Hands')
    runtime.stop()
    await flushPromises()
    expect(pill()).toBeUndefined()
  })
})
