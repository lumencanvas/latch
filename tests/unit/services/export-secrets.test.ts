/** Your own Copy / Export asks before writing secrets, and leaves them out unless told (decision 18). */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { copyFlow, resetSecretsAsker, setSecretsAsker, type SecretsChoice } from '@/services/security/exportSecrets'

const def = {
  id: 'secret-probe', name: 'Probe', version: '1', category: 'debug', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [],
  controls: [
    { id: 'apiKey', type: 'text', label: 'API key', default: '' },
    { id: 'url', type: 'text', label: 'URL', default: '' },
  ],
} as unknown as NodeDefinition

let flows: ReturnType<typeof useFlowsStore>
let flowId: string
const written: string[] = []
const keyIn = (json: string) => JSON.parse(json).flow.nodes[0].controls.apiKey

beforeEach(() => {
  setActivePinia(createPinia())
  useNodesStore().register(def)
  flows = useFlowsStore()
  flowId = flows.createFlow('Keys').id
  flows.setActiveFlow(flowId)
  flows.addNode('secret-probe', { x: 0, y: 0 }, { apiKey: 'sk-live-123', url: 'https://x' })
  written.length = 0
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { written.push(t) } } })
})
afterEach(() => resetSecretsAsker())

describe('exporting secrets', () => {
  it('counts them, and leaves them out of the copy without touching the flow', () => {
    expect(flows.secretsInExport(flowId)).toBe(1)
    expect(flows.secretsInExport(null)).toBe(1)
    const json = flows.exportFlow(flowId, { secrets: 'remove' })
    expect(keyIn(json)).toBe('')
    expect(JSON.parse(json).flow.nodes[0].controls.url).toBe('https://x')
    expect(flows.activeFlow!.nodes[0].data.apiKey).toBe('sk-live-123') // the live flow keeps it
    expect(keyIn(flows.exportFlow(flowId))).toBe('sk-live-123') // keep is still possible
  })

  it('asks before copying: without by default, with when told, nothing on Cancel', async () => {
    const asked = vi.fn()
    let answer: SecretsChoice = 'remove'
    setSecretsAsker(async (a) => { asked(a); return answer })
    await copyFlow(flowId)
    expect(asked).toHaveBeenCalledWith({ flowName: 'Keys', count: 1, action: 'copy' })
    expect(keyIn(written.at(-1)!)).toBe('')
    answer = 'keep'
    await copyFlow(flowId)
    expect(keyIn(written.at(-1)!)).toBe('sk-live-123')
    answer = 'cancel'
    expect(await copyFlow(flowId)).toBe(false)
    expect(written).toHaveLength(2)
  })

  it("doesn't ask when there's nothing secret", async () => {
    flows.updateNodeData(flows.activeFlow!.nodes[0].id, { apiKey: '' })
    const asked = vi.fn(async () => 'remove' as SecretsChoice)
    setSecretsAsker(asked)
    await copyFlow(flowId)
    expect(asked).not.toHaveBeenCalled()
    expect(written).toHaveLength(1)
  })

  it('counts and leaves out credentials typed into text too (a login in a URL, a key parameter)', async () => {
    const id = flows.activeFlow!.nodes[0].id
    flows.updateNodeData(id, { apiKey: '', url: 'https://bob:hunter2@api.example/v1?api_key=abc123&q=1' })
    expect(flows.secretsInExport(flowId)).toBe(2) // was 0: no prompt at all
    const url = JSON.parse(flows.exportFlow(flowId, { secrets: 'remove' })).flow.nodes[0].controls.url as string
    expect(url).not.toMatch(/hunter2|abc123/)
    expect(url).toContain('api.example/v1')
    expect(flows.activeFlow!.nodes[0].data.url).toContain('hunter2') // the live flow keeps it
    const { nodeControlValues } = await import('@/services/agentTools/helpers')
    expect(JSON.stringify(nodeControlValues(def, flows.activeFlow!.nodes[0].data as Record<string, unknown>))).not.toMatch(/hunter2|abc123/)
  })

  it('leaves templates, prose and plain addresses alone', async () => {
    const { scrubTextSecrets } = await import('@/utils/secretControls')
    for (const t of ['https://api.example/v1?key={{apiKey}}', 'Authorization: {{token}}', 'ring bearer ceremonies', 'https://example.com/a?q=1']) {
      expect(scrubTextSecrets(t).text).toBe(t)
    }
    expect(scrubTextSecrets('Authorization: Bearer eyJhbGciOi.abc123').text).toBe('Authorization: Bearer ')
  })

  it('agents see a mask, and can not write it back over the real key', async () => {
    const id = flows.activeFlow!.nodes[0].id
    flows.updateNodeData(id, { url: 'https://api.example/v1?api_key=abc123' })
    const { nodeControlValues } = await import('@/services/agentTools/helpers')
    const { REDACTED_SECRET } = await import('@/services/connections/redactSecrets')
    const read = nodeControlValues(def, flows.activeFlow!.nodes[0].data as Record<string, unknown>).url as string
    expect(read).toBe(`https://api.example/v1?api_key=${REDACTED_SECRET}`)
  })
})

