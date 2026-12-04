/**
 * A toast can carry one button (the update notice's Reload). Pressing it closes the toast and runs
 * its action; toasts without one look as before.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useUIStore } from '@/stores/ui'
import { mount } from '@vue/test-utils'
import NotificationToasts from '@/components/layout/NotificationToasts.vue'

beforeEach(() => setActivePinia(createPinia()))

describe('NotificationToasts', () => {
  it("shows a toast's button, which closes it and runs its action", async () => {
    const ui = useUIStore()
    const run = vi.fn()
    ui.notify('LATCH was updated.', 'info', 0, { label: 'Reload', run })
    const wrapper = mount(NotificationToasts, { global: { stubs: { TransitionGroup: false } } })
    const button = wrapper.get('.toast-action')
    expect(button.text()).toBe('Reload')
    await button.trigger('click')
    expect(run).toHaveBeenCalledTimes(1)
    expect(ui.notifications).toEqual([])
  })

  it('a toast without an action has no button', () => {
    const ui = useUIStore()
    ui.notify('Saved', 'success')
    const wrapper = mount(NotificationToasts)
    expect(wrapper.find('.toast-action').exists()).toBe(false)
    expect(wrapper.text()).toContain('Saved')
    expect(ui.notifications[0]).toEqual({ id: expect.any(Number), level: 'success', message: 'Saved' })
  })
})
