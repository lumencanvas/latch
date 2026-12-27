/** The frame every plain dialog shares: how it's named, how it closes, and where the focus is. */
import { describe, it, expect, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { Info } from '@lucide/vue'
import DialogFrame from '@/components/modals/DialogFrame.vue'

let w: VueWrapper
const opener = document.createElement('button')
afterEach(() => { w.unmount(); opener.remove() })

async function open(props: Record<string, unknown> = {}, slots: Record<string, string> = {}) {
  document.body.append(opener)
  opener.focus()
  w = mount(DialogFrame, { attachTo: document.body, props: { open: false, title: 'Pick one', icon: Info, ...props }, slots: { default: '<input id="a"><input id="b">', ...slots } })
  await w.setProps({ open: true })
  await flushPromises()
}
const dialog = () => document.querySelector<HTMLElement>('[aria-modal="true"]')!
const press = (key: string, more: KeyboardEventInit = {}) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }))
const focused = () => document.activeElement!.id

describe('DialogFrame', () => {
  it('is a dialog named by its title, with what it was given on it', async () => {
    await open({ role: 'alertdialog', 'aria-describedby': 'a' })
    expect(dialog().getAttribute('role')).toBe('alertdialog')
    expect(document.getElementById(dialog().getAttribute('aria-labelledby')!)!.textContent!.trim()).toBe('Pick one')
    expect(dialog().getAttribute('aria-describedby')).toBe('a')
    expect(dialog().querySelector('footer')).toBeNull()
  })

  it('takes the focus, keeps it in, and gives it back', async () => {
    await open({}, { actions: '<button id="ok">OK</button>' })
    expect(focused()).toBe('a')
    press('Tab', { shiftKey: true })
    expect(focused()).toBe('ok')
    press('Tab')
    expect(focused()).toBe('a')
    await w.setProps({ open: false })
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('leaves the focus with content that took it as it appeared', async () => {
    const Taker = { template: '<input id="mine">', mounted() { (this as unknown as { $el: HTMLElement }).$el.focus() } }
    document.body.append(opener)
    opener.focus()
    w = mount({ components: { DialogFrame, Taker }, props: ['open'], setup: () => ({ Info }), template: '<DialogFrame :open="open" title="Write" :icon="Info"><input id="a"><Taker /></DialogFrame>' }, { attachTo: document.body, props: { open: false } })
    await w.setProps({ open: true })
    await flushPromises()
    expect(focused()).toBe('mine')
    await w.setProps({ open: false })
    expect(document.activeElement).toBe(opener)
  })

  it('focuses what is marked, again when its content was replaced', async () => {
    await open({}, { default: '<input id="a"><input id="b" data-autofocus>' })
    expect(focused()).toBe('b')
    document.getElementById('a')!.focus()
    await (w.vm as unknown as { focusFirst(): Promise<void> }).focusFirst()
    expect(focused()).toBe('b')
  })

  it('Escape, the × and a click outside close it; a click inside does not', async () => {
    await open({ closeLabel: 'Close it' })
    const closed = () => w.emitted('close')?.length ?? 0
    press('Escape')
    expect(closed()).toBe(1)
    document.querySelector<HTMLElement>('[aria-label="Close it"]')!.click()
    expect(closed()).toBe(2)
    document.getElementById('a')!.click()
    expect(closed()).toBe(2)
    dialog().parentElement!.click()
    expect(closed()).toBe(3)
  })

  it('one that needs an answer stays on a click outside', async () => {
    await open({ persistent: true })
    dialog().parentElement!.click()
    expect(w.emitted('close')).toBeUndefined()
    press('Escape')
    expect(w.emitted('close')).toHaveLength(1)
  })
})
