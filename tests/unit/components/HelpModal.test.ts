import { describe, it, expect, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useUIStore } from '@/stores/ui'
import HelpModal from '@/components/modals/HelpModal.vue'

describe('HelpModal', () => {
  afterEach(() => { document.body.innerHTML = '' })

  it('leads with the docs', async () => {
    setActivePinia(createPinia())
    const w = mount(HelpModal, { attachTo: document.body })
    useUIStore().openHelp()
    await w.vm.$nextTick()
    const dialog = document.querySelector('[role="dialog"]')!
    const docs = dialog.querySelector('a')!
    expect(docs.textContent).toContain('Read the docs')
    expect(docs.href).toBe('https://latch.design/docs/')
    // Above everything else it says.
    const first = dialog.querySelector('h3')!
    expect(docs.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
