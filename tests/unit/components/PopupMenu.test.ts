/** The menu every right-click and "more" button opens: its keys, how it closes, and where the focus goes. */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import PopupMenu from '@/components/menus/PopupMenu.vue'
import { atPointer, underButton, type MenuPlace } from '@/components/menus/menu'

let w: VueWrapper
const run = vi.fn()
const button = document.createElement('button')
const menu = () => document.querySelector<HTMLElement>('[role="menu"]')
const focused = () => document.activeElement!.textContent!.trim()
const key = (k: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
const down = (on: Element) => on.dispatchEvent(new Event('pointerdown', { bubbles: true }))

async function open(place: Partial<MenuPlace> = {}) {
  document.body.append(button)
  w = mount(PopupMenu, {
    props: {
      at: null, label: 'Actions', onClose: () => void w.setProps({ at: null }),
      groups: [[{ label: 'One', run }, { label: 'Two', run: () => run(document.activeElement) }], [], [{ label: 'Three', danger: true, run }]],
    },
  })
  await w.setProps({ at: { x: 10, y: 20, from: button, ...place } })
  await nextTick()
}
afterEach(() => { w?.unmount(); run.mockReset(); document.body.innerHTML = '' })

describe('PopupMenu', () => {
  it('opens where it was asked, a line between groups, the first item in focus', async () => {
    await open()
    expect([menu()!.style.left, menu()!.style.top]).toEqual(['10px', '20px'])
    expect(menu()!.querySelectorAll('[role="separator"]')).toHaveLength(1)
    expect(focused()).toBe('One')
  })

  it('stays on the screen', async () => {
    await open({ x: 5000, y: -40 })
    expect(parseInt(menu()!.style.left)).toBeLessThan(window.innerWidth)
    expect(menu()!.style.top).toBe('8px')
  })

  it('the arrows go round, Home and End to the ends', async () => {
    await open()
    const at = (k: string) => { key(k); return focused() }
    expect(['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'Home', 'End'].map(at)).toEqual(['Two', 'Three', 'One', 'Three', 'One', 'Three'])
  })

  it('an item runs once it is closed and the focus is back', async () => {
    await open()
    key('ArrowDown')
    ;(document.activeElement as HTMLElement).click()
    expect(run).toHaveBeenCalledWith(button)
    await nextTick()
    expect(menu()).toBeNull()
  })

  it('Escape and Tab close it and give the focus back; a press elsewhere only closes it', async () => {
    for (const k of ['Escape', 'Tab']) {
      await open()
      key(k)
      await nextTick()
      expect(menu(), k).toBeNull()
      expect(document.activeElement, k).toBe(button)
      w.unmount()
    }
    await open()
    down(menu()!)
    await nextTick()
    expect(menu()).not.toBeNull()
    down(button) // a right-clicked thing, pressed again
    await nextTick()
    expect(menu()).toBeNull()
  })

  it('leaves the button that toggles it to do so', async () => {
    await open({ toggles: true })
    down(button)
    await nextTick()
    expect(menu()).not.toBeNull()
  })

  it('knows its place: at the pointer, under the button, or under the thing for the menu key', () => {
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({ left: 3, bottom: 30 } as DOMRect)
    const event = (init: MouseEventInit) => { const e = new MouseEvent('click', init); Object.defineProperty(e, 'currentTarget', { value: button }); return e }
    expect(atPointer(event({ clientX: 7, clientY: 9 }))).toEqual({ x: 7, y: 9, from: button })
    expect(atPointer(event({}))).toEqual({ x: 3, y: 34, from: button })
    expect(underButton(event({ clientX: 7, clientY: 9 }))).toEqual({ x: 3, y: 34, from: button, toggles: true })
  })
})
