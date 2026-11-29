import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import { useUIStore } from '@/stores/ui'
import SettingsView from '@/views/SettingsView.vue'

/** Settings → About shows the build's THIRD_PARTY_LICENSES.txt in place (node parity plan, E14). */

let hash = ''
vi.mock('vue-router', () => ({ useRoute: () => ({ hash }) }))

function respond(body: string, contentType: string, ok = true) {
  return vi.fn(async () => new Response(body, { status: ok ? 200 : 404, headers: { 'content-type': contentType } }))
}

describe('SettingsView licences', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useUIStore()
    hash = ''
  })
  afterEach(() => vi.unstubAllGlobals())

  it('loads and shows the licence file when opened', async () => {
    const fetchMock = respond('LATCH: third-party software notices\nthree@0.184.0 (MIT)', 'text/plain')
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mount(SettingsView)
    const toggle = wrapper.get('button.licences-toggle')
    expect(toggle.attributes('aria-expanded')).toBe('false')

    await toggle.trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('/THIRD_PARTY_LICENSES.txt')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('pre.licences-text').text()).toContain('three@0.184.0 (MIT)')
  })

  it('explains the missing file in development, where the server answers with index.html', async () => {
    vi.stubGlobal('fetch', respond('<!doctype html>', 'text/html'))
    const wrapper = mount(SettingsView)
    await wrapper.get('button.licences-toggle').trigger('click')
    await flushPromises()
    expect(wrapper.find('pre.licences-text').exists()).toBe(false)
    expect(wrapper.text()).toContain('written by the production build')
  })

  it('opens the licences straight away when linked with #licences (from Help)', async () => {
    hash = '#licences'
    vi.stubGlobal('fetch', respond('notices', 'text/plain'))
    const wrapper = mount(SettingsView, { attachTo: document.body })
    await flushPromises()
    expect(wrapper.get('pre.licences-text').text()).toBe('notices')
    expect(document.activeElement).toBe(wrapper.get('button.licences-toggle').element)
    wrapper.unmount()
  })
})
