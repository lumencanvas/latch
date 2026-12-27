import { describe, it, expect } from 'vitest'
import { MONACO_TEXT_INPUT } from '@/services/monaco/monacoEnv'

/**
 * Every Monaco editor must be created with MONACO_TEXT_INPUT (`editContext: false`). Without it,
 * Monaco in Chrome takes keys on a `<div>` that no "is the user typing?" check recognises, and
 * Vue Flow / the canvas keyboard swallow Space and Enter (see monacoEnv.ts).
 */

const sources = import.meta.glob(['../../../src/renderer/**/*.vue', '../../../src/renderer/**/*.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

describe('Monaco editors use the textarea input', () => {
  it('keeps EditContext off', () => {
    expect(MONACO_TEXT_INPUT.editContext).toBe(false)
  })

  it('spreads MONACO_TEXT_INPUT into every monaco.editor.create() call', () => {
    const CALL = /monaco\.editor\.create\(\s*[\w.]+\s*,/ // a real call, not a mention in a comment
    const creates = Object.entries(sources).filter(([, src]) => CALL.test(src))
    expect(creates.length).toBeGreaterThanOrEqual(2) // MonacoEditor.vue, FunctionNode.vue
    for (const [file, src] of creates) {
      for (const call of src.split(CALL).slice(1)) {
        const options = call.slice(0, call.indexOf('})'))
        expect(options, file).toContain('...MONACO_TEXT_INPUT')
      }
    }
  })

  // Over a megabyte: only what's fetched when an editor opens may import it as it loads.
  it('is imported statically by MonacoEditor.vue alone, which only lazyMonacoEditor loads', () => {
    const importing = (what: RegExp) => Object.entries(sources).filter(([, src]) => what.test(src)).map(([f]) => f.split('/').pop())
    expect(importing(/^(import|export) (?!type )[^\n]*'monaco-editor[/']/m)).toEqual(['editor.ts'])
    expect(importing(/^import (?!type )[^\n]*\/monaco\/editor'/m)).toEqual(['MonacoEditor.vue'])
    expect(importing(/^import (?!type )[^\n]*\/MonacoEditor\.vue'/m)).toEqual([])
  })
})
