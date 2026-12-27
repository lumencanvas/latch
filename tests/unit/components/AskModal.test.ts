/** A question asked from code that isn't a component, and the one dialog that shows it. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { ask } from '@/services/ask'
import AskModal from '@/components/modals/AskModal.vue'

let w: VueWrapper
beforeEach(() => { w = mount(AskModal, { attachTo: document.body }) })
afterEach(() => w.unmount())

const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]')
const click = async (name: string) => {
  [...dialog()!.querySelectorAll('button')].find((b) => b.textContent!.trim() === name)!.click()
  await flushPromises()
}
const question = (title = 'Load it?') => ask({ title, text: 'It is large.', yes: 'Load' })

describe('ask()', () => {
  it('shows the question, starts on Cancel, and gives the answer', async () => {
    for (const [button, answer] of [['Load', true], ['Cancel', false]] as const) {
      const asked = question()
      await flushPromises()
      expect(dialog()!.textContent).toContain('It is large.')
      expect(document.activeElement!.textContent!.trim()).toBe('Cancel')
      await click(button)
      expect(await asked).toBe(answer)
      expect(dialog()).toBeNull()
    }
  })

  it('takes closing it as no', async () => {
    const asked = question()
    await flushPromises()
    dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(await asked).toBe(false)
  })

  it('answers no to one that another takes the place of', async () => {
    const first = question()
    const second = question('And this?')
    expect(await first).toBe(false)
    await flushPromises()
    expect(dialog()!.textContent).toContain('And this?')
    await click('Load')
    expect(await second).toBe(true)
  })
})
