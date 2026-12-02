/**
 * The standalone player (roadmap decision 8′): sharing a flow as a link or file, and the player's
 * session (what a link holds, the trust choice on Start, nothing beyond the flow loaded).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { launcherHtml, makePlayerShare, playerOrigin, PUBLIC_ORIGIN } from '@/services/player/share'
import { decodePayload } from '@/services/player/payload'
import { loadPlayerFlow, mainOutputId, readPlayerFlow } from '@/player/session'
import { CODE_DISABLED_KEY, resetImportTrustResolver, setImportTrustResolver } from '@/services/security/flowTrust'

const node = (over: Partial<NodeDefinition>) => ({
  id: 'x', name: 'X', version: '1', category: 'debug', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [], controls: [], ...over,
}) as unknown as NodeDefinition

let flows: ReturnType<typeof useFlowsStore>
let flowId: string

beforeEach(() => {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  nodes.register(node({ id: 'keyed', name: 'Keyed', controls: [{ id: 'apiKey', type: 'text', label: 'API key', default: '' }, { id: 'url', type: 'text', label: 'URL', default: 'https://api.example.com' }] }))
  nodes.register(node({ id: 'picture', name: 'Picture', controls: [{ id: 'asset', type: 'asset-picker', label: 'Image', default: '' }] }))
  nodes.register(node({ id: 'main-output', name: 'Main Output' }))
  nodes.register(node({ id: 'function', name: 'Function', controls: [{ id: 'code', type: 'code', label: 'Code', default: '' }] }))
  flows = useFlowsStore()
  flowId = flows.createFlow('Show <one> & "two"').id
  flows.setActiveFlow(flowId)
  flows.addNode('keyed', { x: 0, y: 0 }, { apiKey: 'sk-live-123' })
  flows.addNode('picture', { x: 0, y: 0 }, { asset: 'asset_9f8e' })
  flows.addNode('picture', { x: 0, y: 0 }, { asset: 'https://example.com/cat.png' })
})
afterEach(() => resetImportTrustResolver())

const payloadOf = (url: string) => decodePayload(url.slice(url.indexOf('#')))

describe('sharing a flow as a player', () => {
  it('makes a /play link on this site that holds the flow, always without its secrets', () => {
    const s = makePlayerShare(flowId)!
    expect(playerOrigin()).toBe(location.origin)
    expect(s.url.startsWith(`${location.origin}/play#1.`)).toBe(true)
    const doc = JSON.parse(payloadOf(s.url))
    const keyed = doc.flow.nodes.find((n: { type: string }) => n.type === 'keyed')
    expect(keyed.controls.apiKey).toBe('')
    expect(flows.activeFlow!.nodes[0].data.apiKey).toBe('sk-live-123') // the flow itself keeps it
    expect([s.tooLong, s.long]).toEqual([false, false])
  })

  it("says which files stay behind (library files, not web addresses) and when there's no Main Output", () => {
    const s = makePlayerShare(flowId)!
    expect(s.filesLeftBehind).toEqual(['Picture'])
    expect(s.noOutput).toBe(true)
    flows.addNode('main-output', { x: 0, y: 0 }, {})
    expect(makePlayerShare(flowId)!.noOutput).toBe(false)
  })

  it('refuses a flow too large for a link', () => {
    const noise = Array.from({ length: 400_000 }, () => Math.random().toString(36).slice(2, 8)).join('')
    flows.addNode('keyed', { x: 0, y: 0 }, { url: noise })
    expect(makePlayerShare(flowId)!.tooLong).toBe(true)
  })

  it('writes a player file with no script: the name escaped, the link opened', () => {
    const s = makePlayerShare(flowId)!
    const html = launcherHtml(s.name, s.url)
    expect(html).toContain('<title>Show &lt;one&gt; &amp; &quot;two&quot; · LATCH</title>')
    expect(html).toContain(`<meta http-equiv="refresh" content="0; url=${s.url}">`)
    expect(html).toContain(`<a href="${s.url}">`)
    expect(html).toContain("default-src 'none'")
    expect(html).not.toMatch(/<script/i)
    expect(() => launcherHtml('x', 'javascript:alert(1)//play#1.a')).toThrow()
    expect(() => launcherHtml('x', `${PUBLIC_ORIGIN}/play#1.a"><script>`)).toThrow()
  })
})

describe('the player session', () => {
  function shared(): string {
    flows.addNode('function', { x: 0, y: 0 }, { code: 'return fetch("https://x.example")' })
    flows.addNode('main-output', { x: 0, y: 0 }, {})
    return payloadOf(makePlayerShare(flowId)!.url)
  }

  it('reads what a link holds without loading it', () => {
    const json = shared()
    setActivePinia(createPinia()) // a fresh page
    useNodesStore().register(node({ id: 'function', name: 'Function', controls: [{ id: 'code', type: 'code', label: 'Code', default: '' }] }))
    const f = readPlayerFlow(json)
    expect(f.name).toBe('Show <one> & "two"')
    expect(f.summary.codeNodes).toHaveLength(1)
    expect(f.summary.hosts).toContain('example.com')
    expect(useFlowsStore().flows).toHaveLength(0)
    expect(() => readPlayerFlow('{"nope":1}')).toThrow(/doesn't hold a LATCH flow/)
    expect(() => readPlayerFlow('{"cut')).toThrow(/damaged/)
  })

  it('on Start, loads only the flow, with code off unless trusted; Cancel loads nothing', async () => {
    const json = shared()
    const f = readPlayerFlow(json)
    const code = () => flows.activeFlow!.nodes.find((n) => n.data.nodeType === 'function')!.data[CODE_DISABLED_KEY]

    flows.createFlow('Someone else’s flow') // the store holds only what the player loads
    expect(await loadPlayerFlow(json, f)).toEqual({ codeRuns: false }) // no prompt shown: secure default
    expect(flows.flows.map((x) => x.name)).toEqual(['Show <one> & "two"'])
    expect(code()).toBe(true)
    expect(mainOutputId()).toBe(flows.activeFlow!.nodes.find((n) => n.data.nodeType === 'main-output')!.id)

    setImportTrustResolver(async () => 'trust')
    expect(await loadPlayerFlow(json, f)).toEqual({ codeRuns: true })
    expect(code()).toBeUndefined()

    setImportTrustResolver(async () => 'cancel')
    flows.createFlow('Left alone')
    const before = flows.flows.length
    expect(await loadPlayerFlow(json, f)).toBeNull()
    expect(flows.flows.length).toBe(before)
  })
})
