/** Your own Copy / Export asks before writing secrets, and leaves them out unless told (decision 18). */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { copyFlow, resetSecretsAsker, setSecretsAsker, type SecretsChoice } from '@/services/security/exportSecrets'
import { isSecretControl } from '@/utils/secretControls'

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
    expect(flows.secretsInExport(flowId)).toHaveLength(1)
    expect(flows.secretsInExport(null)).toHaveLength(1)
    const json = flows.exportFlow(flowId, { secrets: 'remove' })
    expect(keyIn(json)).toBe('')
    expect(JSON.parse(json).flow.nodes[0].controls.url).toBe('https://x')
    expect(flows.activeFlow!.nodes[0].data.apiKey).toBe('sk-live-123') // the live flow keeps it
    expect(keyIn(flows.exportFlow(flowId))).toBe('sk-live-123') // keep is still possible
  })

  it('asks before copying: without by default, with when told, nothing on Cancel', async () => {
    const asked = vi.fn()
    let answer: SecretsChoice = { keep: new Set() }
    setSecretsAsker(async (a) => { asked(a); return answer })
    await copyFlow(flowId)
    expect(asked).toHaveBeenCalledWith({
      flowName: 'Keys',
      action: 'copy',
      items: [expect.objectContaining({ where: 'Probe', control: 'API key', kind: 'field', preview: '•••' })],
    })
    expect(keyIn(written.at(-1)!)).toBe('')
    answer = { keep: new Set(flows.secretsInExport(flowId).map((s) => s.key)) }
    await copyFlow(flowId)
    expect(keyIn(written.at(-1)!)).toBe('sk-live-123')
    answer = 'cancel'
    expect(await copyFlow(flowId)).toBe(false)
    expect(written).toHaveLength(2)
  })

  it('tells a token (a secret) from a token count, by control id', () => {
    for (const id of ['token', 'accessToken', 'API_TOKEN', 'bot_token', 'tokenSecret', 'password', 'apiKey']) expect(isSecretControl({ id }), id).toBe(true)
    for (const id of ['maxTokens', 'tokens', 'numTokens', 'tokenizer', 'url']) expect(isSecretControl({ id }), id).toBe(false)
    // The LLM nodes' Max Tokens: kept in the file, not listed.
    useNodesStore().register({ ...def, id: 'llm-probe', controls: [{ id: 'maxTokens', type: 'number', label: 'Max Tokens', default: 512 }] } as unknown as NodeDefinition)
    const llm = flows.createFlow('LLM').id
    flows.setActiveFlow(llm)
    flows.addNode('llm-probe', { x: 0, y: 0 }, { maxTokens: 256 })
    expect(flows.secretsInExport(llm)).toHaveLength(0)
    expect(JSON.parse(flows.exportFlow(llm, { secrets: 'remove' })).flow.nodes[0].controls.maxTokens).toBe(256)
  })

  it("doesn't ask when there's nothing secret", async () => {
    flows.updateNodeData(flows.activeFlow!.nodes[0].id, { apiKey: '' })
    const asked = vi.fn(async (): Promise<SecretsChoice> => ({ keep: new Set() }))
    setSecretsAsker(asked)
    await copyFlow(flowId)
    expect(asked).not.toHaveBeenCalled()
    expect(written).toHaveLength(1)
  })

  it('counts and leaves out credentials typed into text too (a login in a URL, a key parameter)', async () => {
    const id = flows.activeFlow!.nodes[0].id
    flows.updateNodeData(id, { apiKey: '', url: 'https://bob:hunter2@api.example/v1?api_key=abc123&q=1' })
    // One value holding two credentials: one row, both masked (was no prompt at all).
    expect(flows.secretsInExport(flowId)).toEqual([
      expect.objectContaining({ control: 'URL', kind: 'in text', preview: 'https://•••@api.example/v1?api_key=•••&q=1' }),
    ])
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


/** Decision 28: the prompt lists each value holding a secret, and the export carries the ticked ones. */
describe('choosing which secrets go into your own export', () => {
  const wide = {
    id: 'secret-wide', name: 'Wide', version: '1', category: 'debug', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [],
    controls: [
      { id: 'login', type: 'text', label: 'Login', default: '', props: { type: 'password' } },
      { id: 'url', type: 'text', label: 'URL', default: '' },
      { id: 'endpoint', type: 'text', label: 'Endpoint', default: '' },
      { id: 'headers', type: 'text', label: 'Headers', default: '' },
      { id: 'template', type: 'text', label: 'Template', default: '' },
    ],
  } as unknown as NodeDefinition
  const expression = { ...wide, id: 'expression', name: 'Expression', controls: [{ id: 'expression', type: 'code', label: 'Expression', default: '' }] } as unknown as NodeDefinition
  let nodeId: string

  beforeEach(() => {
    useNodesStore().register(wide)
    useNodesStore().register(expression)
    flows.updateNodeData(flows.activeFlow!.nodes[0].id, { apiKey: '' })
    nodeId = flows.addNode('secret-wide', { x: 0, y: 0 }, {
      login: 'hunter2',
      url: 'https://bob:pw42@api.example/v1',
      endpoint: 'https://api.example/v2?api_key=abc123&q=1',
      headers: 'Authorization: Bearer eyJhbGciOi.abc123',
      template: 'https://api.example/v1?key={{apiKey}} Authorization: {{token}}',
    })!.id
    flows.addNode('expression', { x: 0, y: 0 }, { expression: 'fetch("https://x/?token=abc123")' })
  })

  const controlsOf = (json: string, id = nodeId) =>
    (JSON.parse(json).flow.nodes as Array<{ id: string; controls: Record<string, string> }>).find((n) => n.id === id)!.controls

  it('lists each one, masked, with where it is; not templates or code', () => {
    const list = flows.secretsInExport(flowId)
    expect(list.map((s) => [s.where, s.control, s.kind, s.preview])).toEqual([
      ['Wide', 'Login', 'field', '•••'],
      ['Wide', 'URL', 'in text', 'https://•••@api.example/v1'],
      ['Wide', 'Endpoint', 'in text', 'https://api.example/v2?api_key=•••&q=1'],
      ['Wide', 'Headers', 'in text', 'Authorization: Bearer •••'],
    ])
    expect(new Set(list.map((s) => s.key)).size).toBe(4)
    expect(JSON.stringify(list)).not.toMatch(/hunter2|pw42|abc123|eyJhbGciOi/)
  })

  it('carries only the ticked ones; the rest are emptied or cut out of their text', () => {
    const list = flows.secretsInExport(flowId)
    const pick = (...controls: string[]) => new Set(list.filter((s) => controls.includes(s.control)).map((s) => s.key))
    const c = controlsOf(flows.exportFlow(flowId, { secrets: { keep: pick('Endpoint', 'Login') } }))
    expect(c.login).toBe('hunter2')
    expect(c.endpoint).toBe('https://api.example/v2?api_key=abc123&q=1')
    expect(c.url).toBe('https://api.example/v1')
    expect(c.headers).toBe('Authorization: Bearer ')
    expect(c.template).toBe('https://api.example/v1?key={{apiKey}} Authorization: {{token}}')
    const none = controlsOf(flows.exportFlow(flowId, { secrets: { keep: new Set() } }))
    expect(none).toMatchObject({ login: '', url: 'https://api.example/v1', endpoint: 'https://api.example/v2?api_key=&q=1' })
    expect(JSON.stringify(controlsOf(flows.exportFlow(flowId, { secrets: 'remove' })))).toBe(JSON.stringify(none))
    // Code travels as written either way.
    const code = JSON.parse(flows.exportFlow(flowId, { secrets: 'remove' })).flow.nodes.find((n: { type: string }) => n.type === 'expression')
    expect(code.controls.expression).toContain('token=abc123')
  })

  it('lists and chooses presets and scenes too', () => {
    const flow = flows.activeFlow!
    flow.presets = { 'secret-wide': [{ name: 'Live', values: { login: 'p-live' } }] }
    flow.scenes = [{ id: 'sc1', name: 'Drop', values: { [nodeId]: { endpoint: 'https://h/?token=t0k3n' } } }]
    const list = flows.secretsInExport(flowId)
    const preset = list.find((s) => s.where === 'Wide preset “Live”')!
    const scene = list.find((s) => s.where === 'Scene “Drop” · Wide')!
    expect([preset.control, preset.kind, scene.control, scene.preview]).toEqual(['Login', 'field', 'Endpoint', 'https://h/?token=•••'])
    const doc = JSON.parse(flows.exportFlow(flowId, { secrets: { keep: new Set([scene.key]) } })).flow
    expect(doc.presets['secret-wide'][0].values.login).toBe('')
    expect(doc.scenes[0].values[nodeId].endpoint).toBe('https://h/?token=t0k3n')
  })

  it("names the flow of each row, subflows included, and keys them apart", async () => {
    const { SUBFLOW_INSTANCE_TYPE } = await import('@/engine/expandGraph')
    const sub = flows.createSubflow('Inner')
    flows.setActiveFlow(sub.id)
    const inner = flows.addNode('secret-wide', { x: 0, y: 0 }, { login: 'inner-pw' })!.id
    flows.setActiveFlow(flowId)
    flows.addNode(SUBFLOW_INSTANCE_TYPE, { x: 0, y: 0 }, { subflowId: sub.id })
    const list = flows.secretsInExport(flowId)
    const innerRow = list.find((s) => s.flowName === 'Inner')!
    expect(innerRow).toMatchObject({ where: 'Wide', control: 'Login', kind: 'field' })
    expect(list.filter((s) => s.control === 'Login').map((s) => s.flowName)).toEqual(['Keys', 'Inner'])
    const out = JSON.parse(flows.exportFlow(flowId, { secrets: { keep: new Set([innerRow.key]) } }))
    const byName = (n: string) => out.exportedFlows.find((d: { flow: { name: string } }) => d.flow.name === n).flow.nodes
    expect(byName('Inner').find((n: { id: string }) => n.id === inner).controls.login).toBe('inner-pw')
    expect(byName('Keys').find((n: { id: string }) => n.id === nodeId).controls.login).toBe('')
  })

  it('copies the chosen ones and says how many; a key it never listed stays out', async () => {
    const { useUIStore } = await import('@/stores/ui')
    const notify = vi.spyOn(useUIStore(), 'notify')
    setSecretsAsker(async (a) => ({ keep: new Set([a.items[0].key, 'not-listed']) }))
    expect(await copyFlow(flowId)).toBe(true)
    const c = controlsOf(written.at(-1)!)
    expect(c.login).toBe('hunter2')
    expect(c.url).toBe('https://api.example/v1')
    expect(notify).toHaveBeenLastCalledWith(expect.stringContaining('with 1 of its 4 secrets'), 'success')
    setSecretsAsker(async () => ({ keep: new Set(['not-listed']) }))
    await copyFlow(flowId)
    expect(controlsOf(written.at(-1)!).login).toBe('')
    expect(notify).toHaveBeenLastCalledWith(expect.stringContaining('without its secrets'), 'success')
  })
})
