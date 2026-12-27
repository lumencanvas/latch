/** The connection manager: making, changing, trying and deleting a connection, and not losing edits. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { getConnectionManager } from '@/services/connections'
import type { BaseConnectionConfig } from '@/services/connections/types'
import { useConnectionsStore } from '@/stores/connections'
import { useFlowsStore } from '@/stores/flows'
import ConnectionManagerModal from '@/components/connections/ConnectionManagerModal.vue'

const api = { id: 'api', name: 'API', protocol: 'http', baseUrl: 'https://api.test', timeout: 1000 }
const llm = { id: 'llm', name: 'Model', protocol: 'ai-endpoint', api: 'openai', baseUrl: 'http://llm.test/v1', model: 'gemma', apiKey: 'sesame' }

let w: VueWrapper
let store: ReturnType<typeof useConnectionsStore>
const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')
const question = () => document.querySelector<HTMLElement>('[role="alertdialog"]')
const button = (name: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent!.trim()) === name)
const click = async (name: string, within?: ParentNode) => { button(name, within)!.click(); await flushPromises() }
const field = (label: string) => document.getElementById([...document.querySelectorAll('label')].find((l) => l.textContent!.trim() === label)!.htmlFor) as HTMLInputElement
async function type(label: string, text: string) {
  field(label).value = text
  field(label).dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}
const said = () => document.querySelector('.said')!.textContent!.trim()
const kept = (id: string) => getConnectionManager().exportConnections().find((c) => c.id === id) as Record<string, unknown> | undefined
const open = async (id?: string) => { if (id) store.selectConnection(id); store.openModal(); await flushPromises() }

beforeEach(async () => {
  setActivePinia(createPinia())
  store = useConnectionsStore()
  store.replaceConnections([api, llm] as unknown as BaseConnectionConfig[])
  fetched.mockReset().mockImplementation(async () => new Response('', { status: 404 }))
  vi.stubGlobal('fetch', fetched)
  w = mount(ConnectionManagerModal, { attachTo: document.body })
})
afterEach(() => { w.unmount(); store.replaceConnections([]); vi.unstubAllGlobals() })

describe('changing one', () => {
  it('saves what was typed, and has nothing to save after', async () => {
    await open('api')
    expect(button('Save')!.disabled).toBe(true)
    await type('Base URL', 'https://two.test')
    await type('Name', 'Second')
    await click('Save')
    expect(kept('api')).toMatchObject({ name: 'Second', baseUrl: 'https://two.test', timeout: 1000 })
    expect(said()).toBe('Saved')
    expect(button('Save')!.disabled).toBe(true)
    expect(field('Name').value).toBe('Second')
  })

  it('keeps a saved password until another is typed, and never shows it', async () => {
    await open('llm')
    expect(field('API key').value).toBe('')
    expect(field('API key').placeholder).toContain('Saved')
    await type('Model', 'qwen')
    await click('Save')
    expect(kept('llm')).toMatchObject({ model: 'qwen', apiKey: 'sesame' })
    await type('API key', 'new')
    await click('Save')
    expect(kept('llm')!.apiKey).toBe('new')
    expect(field('API key').value).toBe('')
    await type('API key', 'x')
    await type('API key', '')
    await click('Save')
    expect(kept('llm')!.apiKey).toBe('')
  })

  it('keeps an HTTP connection\'s headers, and shows only the names of those that can be a key', async () => {
    const named = (name: string) => [...document.querySelectorAll<HTMLInputElement>('input')].filter((i) => i.getAttribute('aria-label') === name)
    const put = async (input: HTMLInputElement, text: string) => { input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })); await flushPromises() }
    const add = async (name: string, value: string) => {
      await click('Add header')
      expect(document.activeElement).toBe(named('Header name').at(-1))
      await put(named('Header name').at(-1)!, name)
      await put(named(`Value of ${name}`)[0], value)
    }
    await open('api')
    await add('Authorization', 'Bearer abc')
    await add('Accept', 'text/plain')
    expect([named('Value of Authorization')[0].type, named('Value of Accept')[0].type]).toEqual(['password', 'text'])
    await click('Save')
    expect(kept('api')!.headers).toEqual({ Authorization: 'Bearer abc', Accept: 'text/plain' })
    expect(button('Save')!.disabled).toBe(true)
    expect([named('Value of Authorization')[0].value, named('Value of Accept')[0].value]).toEqual(['', 'text/plain'])
    expect(named('Value of Authorization')[0].placeholder).toContain('Saved')

    await type('Base URL', 'https://two.test')
    await click('Test')
    expect(fetched.mock.calls.at(-1)![1].headers).toEqual({ Authorization: 'Bearer abc', Accept: 'text/plain' })

    // Under another name there's nothing kept, so it's asked for again.
    await put(named('Header name')[0], 'X-Key')
    expect(named('Value of X-Key')[0].placeholder).toBe('Value')
    await click('Remove header Accept')
    await click('Save')
    expect(kept('api')!.headers).toEqual({ 'X-Key': '' })
  })

  it('a number left empty stays what it was', async () => {
    await open('api')
    await type('Timeout (ms)', '')
    expect(button('Save')!.disabled).toBe(true)
    field('Timeout (ms)').dispatchEvent(new Event('blur'))
    expect(field('Timeout (ms)').value).toBe('1000')
  })

  it.each(['another', 'a new one', 'closing'])('asks before edits are left behind (%s)', async (how) => {
    await open('api')
    await type('Base URL', 'https://two.test')
    const go = () => click(how === 'another' ? 'Edit connection Model' : how === 'closing' ? 'Close connections' : 'Add Connection')
    await go()
    await click('Keep editing')
    expect(field('Base URL').value).toBe('https://two.test')
    await go()
    await click('Discard')
    expect(kept('api')!.baseUrl).toBe('https://api.test')
    if (how === 'another') expect(field('Name').value).toBe('Model')
    else if (how === 'closing') expect(dialog()).toBeNull()
    else expect(document.body.textContent).toContain('WebSocket')
    await open('api')
    expect(field('Base URL').value).toBe('https://api.test')
  })

  it('saves from the question, then goes on', async () => {
    await open('api')
    await type('Base URL', 'https://two.test')
    await click('Edit connection Model')
    await click('Save', question()!)
    expect(kept('api')!.baseUrl).toBe('https://two.test')
    expect(field('Name').value).toBe('Model')
  })
})

describe('making one', () => {
  it('starts from its type, connects to nothing, and is the one picked after', async () => {
    await open()
    await click('Add Connection')
    ;[...document.querySelectorAll<HTMLElement>('.protocol-card')].find((c) => c.textContent!.includes('HTTP/REST'))!.click()
    await flushPromises()
    expect(document.activeElement).toBe(field('Name'))
    await click('Edit connection API') // untouched: nothing to ask about
    expect(question()).toBeNull()
    await click('Add Connection')
    ;[...document.querySelectorAll<HTMLElement>('.protocol-card')].find((c) => c.textContent!.includes('HTTP/REST'))!.click()
    await flushPromises()
    await type('Name', 'Weather')
    await click('Create')
    const made = getConnectionManager().exportConnections().find((c) => c.name === 'Weather')!
    expect(made).toMatchObject({ protocol: 'http', autoConnect: false, baseUrl: 'https://api.example.com' })
    expect(store.selectedConnectionId).toBe(made.id)
    expect(said()).toBe('Created')
    expect(button('Save')!.disabled).toBe(true)
    expect(fetched).not.toHaveBeenCalled()
  })
})

describe('trying one', () => {
  it('tries what is typed, saved or not, and leaves the connection alone', async () => {
    await open('api')
    await type('Base URL', 'https://two.test')
    await click('Test')
    expect(fetched.mock.calls.map(([url]) => url)).toEqual(['https://two.test'])
    expect(said()).toBe('Connected')
    expect(kept('api')!.baseUrl).toBe('https://api.test')
    expect(store.getStatus('api')?.status).toBe('disconnected')
    expect(store.getAdapter('api')!.status).toBe('disconnected')
    await type('Base URL', 'https://three.test')
    expect(said()).toBe('')
  })

  it.each([
    ['nothing there', 'https://gone.test', false, 'Nothing answers'],
    ['one that keeps pages out', 'https://gone.test', true, 'CORS'],
    ['no address', 'api.test', false, 'http:// or https://'],
  ])('says what is wrong: %s', async (_, url, isThere, says) => {
    fetched.mockImplementation(async (_url, init) => { if (init.mode === 'no-cors' && isThere) return new Response(''); throw new TypeError('Failed to fetch') })
    await open('api')
    await type('Base URL', url)
    await click('Test')
    expect(said()).toContain(says)
  })

  it('an answer that comes after an edit is dropped', async () => {
    let answer!: (r: Response) => void
    fetched.mockImplementation(() => new Promise((r) => { answer = r }))
    await open('api')
    await click('Test')
    expect(button('Testing…')!.disabled).toBe(true)
    await type('Base URL', 'https://two.test')
    expect(button('Test')!.disabled).toBe(false)
    answer(new Response(''))
    await flushPromises()
    expect(said()).toBe('')
  })

  it("an AI server is asked for its models, with the saved key, and the one named is looked for", async () => {
    fetched.mockImplementation(async () => new Response(JSON.stringify({ data: [{ id: 'qwen' }, { id: 'gemma:latest' }] })))
    await open('llm')
    await click('Test')
    expect(fetched.mock.calls[0][0]).toContain('http://llm.test/v1/models')
    expect((fetched.mock.calls[0][1].headers as Record<string, string>).authorization).toBe('Bearer sesame')
    expect(said()).toBe('Connected')
    await type('Model', 'llama')
    await click('Test')
    expect(said()).toBe('The server has no “llama”. It has qwen, gemma:latest')
    fetched.mockImplementation(async () => new Response('', { status: 401 }))
    await click('Test')
    expect(said()).toContain("doesn't take this key")
  })
})

it('deleting says what uses it, and asks first', async () => {
  const flows = useFlowsStore()
  flows.createFlow('Mine')
  flows.addNode('http-request', { x: 0, y: 0 }, { connectionId: 'api' })
  await open('api')
  await click('Delete')
  expect(question()!.textContent).toContain('One node uses it')
  await click('Cancel', question()!)
  expect(kept('api')).toBeDefined()
  await click('Delete')
  await click('Delete', question()!)
  expect(kept('api')).toBeUndefined()
  expect(document.body.textContent).toContain('Pick a connection')
  expect(dialog()!.contains(document.activeElement)).toBe(true)
})
