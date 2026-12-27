/** Making, changing, trying and deleting an HTTP connection's request templates, from a node's control. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useConnectionsStore } from '@/stores/connections'
import type { HttpConnectionConfig, HttpEndpointTemplate } from '@/services/connections/types'
import TemplateControl from '@/components/connections/TemplateControl.vue'

const user: HttpEndpointTemplate = {
  id: 'user', name: 'Get user', method: 'GET', path: '/users/{{id}}?deep={{deep}}',
  parameters: [
    { name: 'id', type: 'number', required: true, description: 'Whose' },
    { name: 'deep', type: 'json', default: { all: true } },
  ],
}
const list: HttpEndpointTemplate = { id: 'list', name: 'List', method: 'GET', path: '/users' }

let w: VueWrapper
let connections: ReturnType<typeof useConnectionsStore>
const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } })

const saved = () => (connections.connections.find((c) => c.id === 'api') as HttpConnectionConfig).templates!
const chosen = () => w.emitted('update:modelValue')?.map(([id]) => id) ?? []
const dialogs = () => [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')]
const button = (text: string) => [...document.querySelectorAll('button')].filter((b) => b.textContent!.trim() === text || b.getAttribute('aria-label') === text).at(-1)!
const press = async (text: string) => { button(text).click(); await flushPromises() }
const fields = (placeholder: string) => [...document.querySelectorAll<HTMLInputElement>(`[placeholder="${placeholder}"]`)]
async function type(el: HTMLInputElement, text: string) {
  el.value = text
  el.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}
async function openEditor(name?: string) {
  await w.get('.template-select-trigger').trigger('click')
  await press(name ? `Edit template ${name}` : 'Add Template')
}
/** The box a parameter's value to try goes in. */
const tryField = (name: string) => [...document.querySelectorAll('label')].find((l) => l.textContent!.trim() === name)!.parentElement!.querySelector('input')!
/** What a run asked for: the last request, its first being the connection's own check. */
const asked = () => fetched.mock.calls.at(-1)![0]

beforeEach(() => {
  setActivePinia(createPinia())
  connections = useConnectionsStore()
  connections.replaceConnections([{ id: 'api', name: 'API', protocol: 'http', baseUrl: 'https://api.test', templates: structuredClone([user, list]) } as unknown as HttpConnectionConfig])
  fetched.mockReset().mockImplementation(async () => json({ ok: 1 }))
  vi.stubGlobal('fetch', fetched)
  w = mount(TemplateControl, { attachTo: document.body, props: { modelValue: 'user', connectionId: 'api', allowInline: true } })
})
afterEach(() => { w.unmount(); vi.unstubAllGlobals(); document.body.innerHTML = '' })

describe('the form', () => {
  it('a new template is saved, and chosen for the node that asked', async () => {
    await openEditor()
    await type(fields('Get User, Create Order...')[0], ' Make ')
    await type(fields('/users/{{userId}}')[0], '/things/{{kind}}')
    for (const what of ['Add header', 'Add parameter', 'Add parameter']) await press(what)
    await type(fields('Authorization')[0], 'X-Kind')
    await type(fields('Value')[0], '{{kind}}')
    await type(fields('name').at(-1)!, 'kind')
    await type(fields('default').at(-1)!, 'small')
    await press('Create Template')
    const made = saved()[2]
    expect(made).toMatchObject({ name: 'Make', method: 'GET', path: '/things/{{kind}}', headers: { 'X-Kind': '{{kind}}' } })
    expect(made.parameters).toEqual([{ name: 'kind', type: 'string', default: 'small', required: false }]) // the blank one is left out
    expect(chosen()).toEqual([made.id])
  })

  it('Cancel leaves the template as it was, its parameters too', async () => {
    await openEditor('Get user')
    await type(fields('name')[0], 'who')
    await press('Cancel')
    expect(saved()).toEqual([user, list])
  })

  it('saving an unchanged one changes nothing', async () => {
    await openEditor('Get user')
    await press('Save Changes')
    expect(saved()).toEqual([user, list])
    expect(chosen()).toEqual([])
  })
})

describe('trying it', () => {
  it('sends what is in the form, the template\'s own value for one left blank, and never touches what is saved', async () => {
    await openEditor('Get user')
    await type(tryField('id'), '7')
    let during: unknown
    fetched.mockImplementation(async () => { during = structuredClone(JSON.parse(JSON.stringify(saved()))); return json({ name: 'Ada' }) })
    await press('Run Test')
    expect(asked()).toBe('https://api.test/users/7?deep={"all":true}')
    expect(during).toEqual([user, list])
    expect(document.querySelector('pre')!.textContent).toContain('"name": "Ada"')
  })

  it('says what a required one needs, and what the server said', async () => {
    await openEditor('Get user')
    await press('Run Test')
    expect(document.body.textContent).toContain('The template needs "id"')
    await type(tryField('id'), '7')
    fetched.mockImplementation(async () => new Response('gone', { status: 410 }))
    await press('Run Test')
    expect(document.body.textContent).toContain('HTTP 410: gone')
    expect(document.body.textContent).not.toContain('The template needs')
  })

  it('a value to try stays when its parameter is renamed', async () => {
    await openEditor('Get user')
    await type(tryField('id'), '7')
    await type(fields('name')[0], '')
    await type(fields('name')[0], 'who')
    expect(tryField('who').value).toBe('7')
  })

  it('one template\'s answer isn\'t shown for the next, even one that comes late', async () => {
    await openEditor('List')
    await press('Run Test')
    expect(document.querySelector('pre')).not.toBeNull()
    await press('Cancel')
    await openEditor('Get user')
    expect(document.querySelector('pre')).toBeNull()
    await press('Cancel')

    await openEditor('List')
    let answer!: (r: Response) => void
    fetched.mockImplementation((_, init) => (init.method === 'HEAD' ? Promise.resolve(json(1)) : new Promise((r) => { answer = r })))
    await press('Run Test')
    await press('Cancel')
    await openEditor('Get user')
    answer(json({ late: true }))
    await flushPromises()
    expect(document.querySelector('pre')).toBeNull()
    expect(button('Run Test').disabled).toBe(false)
  })
})

describe('deleting it', () => {
  it('asks first, and leaves the node without a template', async () => {
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    await openEditor('Get user')
    await press('Delete')
    expect(confirm).not.toHaveBeenCalled()
    expect(dialogs()).toHaveLength(2)
    expect(dialogs()[1].textContent).toContain('Get user')
    await press('Cancel')
    expect(dialogs()).toHaveLength(1)
    expect(saved()).toHaveLength(2)

    await press('Delete')
    await press('Delete')
    expect(saved()).toEqual([list])
    expect(chosen()).toEqual([''])
    expect(dialogs()).toHaveLength(0)
    expect(document.activeElement).toBe(w.get('.template-select-trigger').element)
  })

  it('one the node doesn\'t use leaves the node alone', async () => {
    await openEditor('List')
    await press('Delete')
    await press('Delete')
    expect(saved()).toEqual([user])
    expect(chosen()).toEqual([])
  })
})

describe('the dialog', () => {
  it('names every field, and Escape closes it', async () => {
    await openEditor('Get user')
    const dialog = dialogs()[0]
    const unnamed = [...dialog.querySelectorAll<HTMLInputElement>('input, select, textarea, button')]
      .filter((el) => !(el.labels?.length || el.getAttribute('aria-label') || (el.tagName === 'BUTTON' && el.textContent!.trim())))
    expect(unnamed.map((el) => el.outerHTML)).toEqual([])
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(dialogs()).toHaveLength(0)
    expect(document.activeElement).toBe(w.get('.template-select-trigger').element)
  })

  it('keeps the focus when a row comes or goes', async () => {
    await openEditor('Get user')
    await press('Add header')
    expect(document.activeElement).toBe(fields('Authorization')[0])
    await press('Remove header 1')
    expect(document.activeElement).toBe(button('Add header'))
    await press('Remove parameter id')
    expect(dialogs()[0].contains(document.activeElement)).toBe(true)
  })
})
