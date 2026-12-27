/**
 * EditorView's window shortcuts (refactor 3.4): which key runs which action, that typing in a field
 * is left alone, that paste is left to the paste event, and that Cmd+Shift+G unpacks (macOS reports
 * the letter lower-case with Cmd held).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { effectScope } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useEditorShortcuts, type EditorShortcutActions } from '@/composables/useEditorShortcuts'

let actions: { [K in keyof EditorShortcutActions]: ReturnType<typeof vi.fn> }
let handleKeyDown: (e: KeyboardEvent) => void

beforeEach(() => {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  useFlowsStore().createFlow('T')
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
  actions = {
    copySelectedNodes: vi.fn(), cutSelectedNodes: vi.fn(), duplicateSelectedNodes: vi.fn(), deleteSelected: vi.fn(),
    createSubflowFromSelection: vi.fn(), editSelectedSubflow: vi.fn(), unpackSelectedSubflow: vi.fn(), tidyGraph: vi.fn(),
  }
  handleKeyDown = effectScope().run(() => useEditorShortcuts(actions))!.handleKeyDown
})

const press = (key: string, opts: KeyboardEventInit & { target?: EventTarget } = {}) => {
  const e = new KeyboardEvent('keydown', { key, cancelable: true, ...opts })
  if (opts.target) Object.defineProperty(e, 'target', { value: opts.target })
  handleKeyDown(e)
  return e
}
const called = () => Object.entries(actions).filter(([, f]) => f.mock.calls.length).map(([k]) => k)

describe('editor shortcuts', () => {
  it('maps each key to its action', () => {
    const cases: Array<[string, KeyboardEventInit, keyof EditorShortcutActions]> = [
      ['c', { metaKey: true }, 'copySelectedNodes'],
      ['x', { metaKey: true }, 'cutSelectedNodes'],
      ['d', { metaKey: true }, 'duplicateSelectedNodes'],
      ['g', { metaKey: true }, 'createSubflowFromSelection'],
      ['g', { metaKey: true, shiftKey: true }, 'unpackSelectedSubflow'],
      ['G', { metaKey: true, shiftKey: true }, 'unpackSelectedSubflow'],
      ['e', { metaKey: true }, 'editSelectedSubflow'],
      ['L', { shiftKey: true, altKey: true, code: 'KeyL' }, 'tidyGraph'],
      ['Delete', {}, 'deleteSelected'],
      ['Backspace', {}, 'deleteSelected'],
    ]
    for (const [key, opts, action] of cases) {
      for (const f of Object.values(actions)) f.mockClear()
      const e = press(key, opts)
      expect(called(), `${key} ${JSON.stringify(opts)}`).toEqual([action])
      expect(e.defaultPrevented).toBe(true)
    }
  })

  it('Ctrl does nothing on a Mac; paste is left to the paste event; typing in a field is left alone', () => {
    press('c', { ctrlKey: true })
    expect(called()).toEqual([])
    const v = press('v', { metaKey: true })
    expect(v.defaultPrevented).toBe(false)
    const input = document.createElement('input')
    const typed = press('Backspace', { target: input })
    expect(called()).toEqual([])
    expect(typed.defaultPrevented).toBe(false)
  })

  it('select all marks every node; undo and redo go through history', () => {
    const flows = useFlowsStore()
    const h = useFlowHistory()
    const a = flows.addNode('add', { x: 0, y: 0 })!
    h.withHistory('Add', () => flows.addNode('constant', { x: 0, y: 0 }))
    press('a', { metaKey: true })
    expect(useUIStore().selectedNodes).toHaveLength(2)
    press('z', { metaKey: true })
    expect(flows.activeFlow!.nodes.map((n) => n.id)).toEqual([a.id])
    press('z', { metaKey: true, shiftKey: true })
    expect(flows.activeFlow!.nodes).toHaveLength(2)
    press('z', { metaKey: true })
    press('y', { metaKey: true })
    expect(flows.activeFlow!.nodes).toHaveLength(2)
  })

  it('? toggles help, but not over another dialog', () => {
    const ui = useUIStore()
    press('?')
    expect(ui.helpOpen).toBe(true)
    press('?')
    expect(ui.helpOpen).toBe(false)
    document.body.innerHTML = '<div aria-modal="true"></div>'
    press('?')
    expect(ui.helpOpen).toBe(false)
    document.body.innerHTML = ''
  })

  it('does nothing behind a dialog: Backspace on its button is not for the nodes behind it', () => {
    document.body.innerHTML = '<div aria-modal="true"><button>Close</button></div>'
    for (const [key, opts] of [['Backspace', {}], ['Delete', {}], ['a', { metaKey: true }], ['z', { metaKey: true }], ['d', { metaKey: true }]] as const) {
      expect(press(key, { ...opts, target: document.querySelector('button')! }).defaultPrevented, key).toBe(false)
    }
    expect(called()).toEqual([])
    document.body.innerHTML = ''
  })

  it('leaves copying selected text to the browser', () => {
    const selection = vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'an error' } as Selection)
    expect(press('c', { metaKey: true }).defaultPrevented).toBe(false)
    expect(called()).toEqual([])
    selection.mockReturnValue({ toString: () => '' } as Selection)
    press('c', { metaKey: true })
    expect(called()).toEqual(['copySelectedNodes'])
    selection.mockRestore()
  })

  it('does nothing while the editor is off screen (kept alive under the Control Panel) or in kiosk mode', () => {
    let onScreen = false
    const keys = effectScope().run(() => useEditorShortcuts(actions, () => onScreen))!.handleKeyDown
    const all = (): void => {
      keys(new KeyboardEvent('keydown', { key: 'a', metaKey: true, cancelable: true }))
      keys(new KeyboardEvent('keydown', { key: 'Backspace', cancelable: true }))
      keys(new KeyboardEvent('keydown', { key: '?', cancelable: true }))
    }
    all()
    expect(called()).toEqual([])
    expect(useUIStore().helpOpen).toBe(false)
    onScreen = true
    useUIStore().kiosk = true
    all()
    expect(called()).toEqual([])
    expect(useUIStore().helpOpen).toBe(false)
    useUIStore().kiosk = false
    keys(new KeyboardEvent('keydown', { key: 'Backspace', cancelable: true }))
    expect(called()).toEqual(['deleteSelected'])
  })
})
