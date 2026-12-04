/**
 * The subflow-name dialog, out of EditorView (refactor 3.4): opening focuses and selects the name,
 * Enter and Create confirm, Escape, Cancel and a click outside cancel, a blank name can't be created.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import SubflowNameDialog from '@/components/canvas/SubflowNameDialog.vue'

let w: VueWrapper | null = null
afterEach(() => { w?.unmount(); w = null; document.body.innerHTML = '' })

async function open(name = 'My Subflow') {
  w = mount(SubflowNameDialog, { props: { open: false, name, 'onUpdate:name': (v: string) => w!.setProps({ name: v }) }, attachTo: document.body })
  await w.setProps({ open: true })
  await nextTick()
  await nextTick()
  // Vue ignores an event at a listener attached in the same millisecond (one rendered by that very
  // event); Escape here reaches the overlay's listener after the input's, so wait as a person would.
  await new Promise((r) => setTimeout(r, 2))
  return w
}
const input = () => document.querySelector<HTMLInputElement>('.subflow-name-input')!
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.modal-actions button')].find((b) => b.textContent?.trim() === label)!

describe('SubflowNameDialog', () => {
  it('shows nothing while closed; opening focuses and selects the name', async () => {
    w = mount(SubflowNameDialog, { props: { open: false, name: 'x' }, attachTo: document.body })
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    w.unmount(); w = null
    await open()
    expect(document.activeElement).toBe(input())
    expect([input().selectionStart, input().selectionEnd]).toEqual([0, 'My Subflow'.length])
  })

  it('Enter and Create confirm; typing updates the name', async () => {
    const d = await open()
    input().value = 'Drums'
    input().dispatchEvent(new Event('input'))
    await nextTick()
    expect(d.props('name')).toBe('Drums')
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    button('Create').click()
    expect(d.emitted('confirm')).toHaveLength(2)
  })

  it('Escape, Cancel and a click outside cancel', async () => {
    const d = await open()
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    button('Cancel').click()
    document.querySelector<HTMLElement>('.modal-overlay')!.click()
    expect(d.emitted('cancel')).toHaveLength(3)
    expect(d.emitted('confirm')).toBeUndefined()
  })

  it('asked again while open (Ctrl+G once more), the name gets focus back, selected (review 4)', async () => {
    const d = await open()
    button('Cancel').focus()
    expect(document.activeElement).toBe(button('Cancel'))
    await d.setProps({ request: 2 })
    await nextTick()
    expect(document.activeElement).toBe(input())
    expect([input().selectionStart, input().selectionEnd]).toEqual([0, 'My Subflow'.length])
  })

  it('a blank name disables Create', async () => {
    await open('   ')
    expect(button('Create').disabled).toBe(true)
  })
})
