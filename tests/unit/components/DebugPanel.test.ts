import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'
import DebugPanel from '@/components/debug/DebugPanel.vue'
import { consoleText } from '@/composables/useConsoleCapture'

/**
 * DebugPanel row keyboard a11y (WCAG 2.1.1). The error/monitor rows used to be
 * mouse-only <div @click="highlightNode">. They are now real <button>s (the rows
 * have no nested interactive content, so a direct button is the cleanest fix) with
 * an accessible name, keyboard-operable by contract. The monitor rows share the
 * identical pattern (verified structurally; the error rows are unit-tested here
 * because they are the ones populable without a full running graph).
 */
describe('DebugPanel error-row keyboard accessibility', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('renders each runtime error as a named native button that highlights its node', async () => {
    const runtime = useRuntimeStore()
    const ui = useUIStore()
    runtime.addError({ nodeId: 'node_7', message: 'boom', timestamp: 1 })

    const w = mount(DebugPanel)
    const row = w.get('button.error-item') // native button => keyboard-operable by contract
    expect(row.attributes('aria-label')).toContain('node_7')

    await row.trigger('click')
    expect(ui.inspectedNode).toBe('node_7')
  })
})

describe('DebugPanel console', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows what was logged while it was open, an error by its message, and gives the console back', async () => {
    const own = vi.spyOn(console, 'error').mockImplementation(() => {})
    const before = console.error
    const w = mount(DebugPanel)
    console.error('Load failed:', new TypeError('no such file'), { at: 1 })
    await w.vm.$nextTick()
    expect(own).toHaveBeenCalledTimes(1)
    expect(w.get('.console-message.error .msg-text').text()).toBe('Load failed: TypeError: no such file {\n  "at": 1\n}')
    expect(w.get('.error-badge').text()).toBe('1')

    await w.get('button[aria-label="Clear console"]').trigger('click')
    expect(w.find('.console-message').exists()).toBe(false)
    w.unmount()
    expect(console.error).toBe(before)
  })

  it('says how big an array of numbers is, and cuts a long message', () => {
    expect(consoleText(['wave', new Float32Array(48000)])).toBe('wave Float32Array(48000)')
    expect(consoleText(['x'.repeat(9000)])).toHaveLength(4001)
    expect(consoleText([undefined, null, 1n])).toBe('undefined null 1')
  })
})
