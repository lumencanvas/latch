import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'

const { onDisk, deleted } = vi.hoisted(() => ({ onDisk: { rows: [] as Array<{ repo: string; bytes: number; files: number }> }, deleted: [] as string[] }))
vi.mock('@/services/ai/modelInventory', async (real) => ({
  ...(await real<typeof import('@/services/ai/modelInventory')>()),
  listStoredModels: async () => onDisk.rows,
  deleteStoredModel: async (repo: string) => { deleted.push(repo); onDisk.rows = onDisk.rows.filter((r) => r.repo !== repo); return 0 },
}))

import AIModelManagerModal from '@/components/modals/AIModelManagerModal.vue'
import '@/components/aiModels/ModelManager.vue' // the dialog fetches it when it opens: have it ready
import { AI_MODELS, aiInference, type ModelInfo } from '@/services/ai/AIInference'
import { webLLMService } from '@/services/ai/WebLLMService'
import { WEBLLM_MODELS } from '@/registry/ai/llm/node'

/** The Local AI Models dialog: what it offers, loads and deletes. */
describe('AIModelManagerModal', () => {
  let w: VueWrapper
  /** What the two services say, and how they say it changed. */
  let models: Map<string, Partial<ModelInfo>>
  let autoLoad: string[]
  let selected: Record<string, string>
  let aiChanged: () => void
  let chat: { loaded: string[]; states: Record<string, { status: string; progress: number; error?: string }> }
  let chatChanged: () => void

  const task = (id: string) => AI_MODELS.find((m) => m.id === id)!
  const sentiment = () => task('sentiment-analysis')
  const all = (sel: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>(sel)]
  const card = (name: string) => all('.model-card').find((c) => c.querySelector('.model-name')?.textContent?.trim() === name)!
  const button = (text: string, within: ParentNode = document) => all('button', within).find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement
  const names = () => all('.model-card .model-name').map((n) => n.textContent!.trim())
  const CHAT = 'Chat LLM (Streaming)'
  const listeners = () => {
    const all = new Set<() => void>()
    return { say: () => all.forEach((fn) => fn()), add: (fn: () => void) => { all.add(fn); return () => { all.delete(fn) } } }
  }
  /** What's in it comes with its own chunk. */
  async function open(): Promise<void> {
    useUIStore().openAIModelManager()
    await vi.waitFor(() => expect(all('.model-card').length).toBeGreaterThan(0))
    await flushPromises()
  }

  beforeEach(async () => {
    setActivePinia(createPinia())
    models = new Map(); autoLoad = []; selected = {}; chat = { loaded: [], states: {} }; onDisk.rows = []; deleted.length = 0
    const { getState } = aiInference
    vi.spyOn(aiInference, 'getState').mockImplementation(() => ({
      ...getState.call(aiInference), loadedModels: models as Map<string, ModelInfo>, webgpuAvailable: true, autoLoadModels: autoLoad, selectedModels: selected,
    }))
    const ai = listeners(); aiChanged = ai.say
    vi.spyOn(aiInference, 'subscribe').mockImplementation((fn) => ai.add(fn as () => void))
    vi.spyOn(aiInference, 'saveSettingsToStorage').mockResolvedValue(undefined as never)
    const llm = listeners(); chatChanged = llm.say
    vi.spyOn(webLLMService, 'subscribe').mockImplementation(llm.add)
    vi.spyOn(webLLMService, 'loadedModels').mockImplementation(() => chat.loaded)
    vi.spyOn(webLLMService, 'listLoadStates').mockImplementation(() => Object.entries(chat.states) as never)
    const flows = useFlowsStore()
    flows.createFlow('Mood')
    flows.addNode('sentiment-analysis', { x: 0, y: 0 })
    flows.addNode('mediapipe-hand', { x: 0, y: 0 })
    w = mount(AIModelManagerModal, { attachTo: document.body })
    await open()
  })
  afterEach(() => { w.unmount(); vi.restoreAllMocks(); document.body.innerHTML = '' })

  it('asks before every download is deleted', async () => {
    const clear = vi.spyOn(aiInference, 'clearModelCache').mockResolvedValue()
    button('Clear Cache').click()
    await flushPromises()
    const question = document.querySelector('[role="alertdialog"]')!
    expect(question.textContent).toContain('every downloaded model')
    expect(clear).not.toHaveBeenCalled()
    button('Delete', question).click()
    await flushPromises()
    expect(clear).toHaveBeenCalledOnce()
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
  })

  it('has every kind of model, and filters them', async () => {
    expect(names()).toEqual([CHAT, ...AI_MODELS.map((m) => m.name), 'MediaPipe tracking'])
    button('Audio').click()
    await flushPromises()
    expect(names()).toEqual([...AI_MODELS.filter((m) => m.category === 'audio').map((m) => m.name), 'MediaPipe tracking'])
    button('All').click()
    button('Used in flows').click()
    await flushPromises()
    expect(names()).toEqual([sentiment().name, 'MediaPipe tracking'])
    expect(card(sentiment().name).textContent).toContain('used in Mood')
    button('Used in flows').click()
    button('Downloaded').click()
    await flushPromises()
    expect(names()).toEqual([])
  })

  it('loads the model chosen for a task, says how far it is, and unloads it', async () => {
    const load = vi.spyOn(aiInference, 'loadModel').mockResolvedValue(undefined as never)
    const unload = vi.spyOn(aiInference, 'unloadModel').mockResolvedValue(undefined as never)
    const t = sentiment()
    const key = `${t.task}:${t.defaultModel}`
    const c = () => card(t.name)
    button('Load', c()).click()
    expect(load).toHaveBeenCalledWith(t.task, t.defaultModel)
    models.set(key, { state: 'loading', progress: 41.6 }); aiChanged()
    await flushPromises()
    expect(button('Loading...', c()).disabled).toBe(true)
    expect(c().querySelector('select')!.disabled).toBe(true)
    expect(c().querySelector('.progress-text')!.textContent).toBe('42%')
    models.set(key, { state: 'error', progress: 0, error: 'out of memory' }); aiChanged()
    await flushPromises()
    expect(c().querySelector('.error-message')!.textContent!.trim()).toBe('out of memory')
    models.set(key, { state: 'ready', progress: 100, device: 'webgpu', precision: 'q4', fallbacks: [] } as unknown as ModelInfo); aiChanged()
    await flushPromises()
    expect(c().textContent).toContain('Running on the GPU (WebGPU), q4.')
    expect(document.querySelector('.count')!.textContent).toBe('1 loaded')
    button('Unload', c()).click()
    expect(unload).toHaveBeenCalledWith(t.task, t.defaultModel)
  })

  it('remembers the model picked for a task, with its size and licence', async () => {
    const select = vi.spyOn(aiInference, 'setSelectedModel').mockImplementation((t, m) => { selected[t] = m; aiChanged() })
    const t = AI_MODELS.find((m) => m.alternateModels.length)!
    const alt = t.alternateModels.at(-1)!
    const el = card(t.name).querySelector('select')!
    el.value = alt.id
    el.dispatchEvent(new Event('change'))
    await flushPromises()
    expect(select).toHaveBeenCalledWith(t.id, alt.id)
    expect(aiInference.saveSettingsToStorage).toHaveBeenCalled()
    expect(card(t.name).querySelector('.selected-size')!.textContent).toBe(alt.size)
    expect(card(t.name).querySelector('.model-license')!.textContent).toContain(alt.license)
  })

  it("keys Load on startup by the pipeline's task, not the catalog's id", async () => {
    const add = vi.spyOn(aiInference, 'addAutoLoadModel').mockImplementation((t, m) => { autoLoad.push(`${t}:${m}`); aiChanged() })
    const remove = vi.spyOn(aiInference, 'removeAutoLoadModel').mockImplementation(() => {})
    const t = AI_MODELS.find((m) => m.id !== m.task)!
    const box = () => card(t.name).querySelector<HTMLInputElement>('input[type="checkbox"]')!
    box().click()
    await flushPromises()
    expect(add).toHaveBeenCalledWith(t.task, t.defaultModel)
    expect(box().checked).toBe(true)
    box().click()
    expect(remove).toHaveBeenCalledWith(t.task, t.defaultModel)
  })

  it('loads chat models beside each other', async () => {
    const preload = vi.spyOn(webLLMService, 'preload').mockResolvedValue(true)
    const unload = vi.spyOn(webLLMService, 'unload').mockResolvedValue()
    const [first, second] = WEBLLM_MODELS
    button('Load', card(CHAT)).click()
    expect(preload).toHaveBeenCalledWith(first.id)
    chat.states[first.id] = { status: 'loading', progress: 0.256 }; chatChanged()
    await flushPromises()
    expect(card(CHAT).querySelector('.progress-text')!.textContent).toBe('26%')
    chat = { loaded: [first.id, second.id], states: {} }; chatChanged()
    await flushPromises()
    expect(document.querySelector('.count')!.textContent).toBe('2 loaded')
    expect(all('.loaded-chip', card(CHAT)).map((c) => c.textContent!.trim())).toEqual([first.name, second.name])
    all('.loaded-chip button', card(CHAT))[1].click()
    expect(unload).toHaveBeenLastCalledWith(second.id)
    button('Unload', card(CHAT)).click()
    expect(unload).toHaveBeenLastCalledWith(first.id)
    chat = { loaded: [], states: { [first.id]: { status: 'error', progress: 0, error: 'no shader-f16' } } }; chatChanged()
    await flushPromises()
    expect(card(CHAT).querySelector('.error-message')!.textContent!.trim()).toBe('no shader-f16')
  })

  it('lists what is downloaded, and deletes what no flow uses and nothing has loaded', async () => {
    const t = sentiment()
    const other = AI_MODELS.find((m) => m.id !== t.id && m.defaultModel !== t.defaultModel)!
    onDisk.rows = [{ repo: 'someone/old-model', bytes: 3 * 1024 ** 2, files: 2 }, { repo: t.defaultModel, bytes: 2 * 1024 ** 2, files: 1 }, { repo: other.defaultModel, bytes: 1024 ** 2, files: 1 }]
    models.set(`${other.task}:${other.defaultModel}`, { state: 'ready', progress: 100 })
    useUIStore().closeAIModelManager()
    await flushPromises()
    await open()
    const rows = () => all('.downloads li').map((r) => [r.querySelector('.size')!.textContent, r.querySelector('.when')!.textContent, r.querySelector('.used')!.textContent])
    expect(rows()).toEqual([['3 MB', 'never loaded here', 'no flow uses it'], ['2 MB', 'never loaded here', 'used in Mood'], ['1 MB', 'loaded now', 'no flow uses it']])
    expect(document.querySelector('.downloads .total')!.textContent).toBe('6 MB')
    expect(all('.downloads li button').map((b) => (b as HTMLButtonElement).disabled)).toEqual([false, false, true])
    expect(card(t.name).textContent).toContain('downloaded, 2 MB')
    button('Free 3 MB unused').click()
    await flushPromises()
    expect(deleted).toEqual(['someone/old-model'])
    expect(rows()).toHaveLength(2)
    all('.downloads li button')[0].click()
    await flushPromises()
    expect(deleted).toEqual(['someone/old-model', t.defaultModel])
  })
})
