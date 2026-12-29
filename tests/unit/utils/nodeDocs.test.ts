import { describe, it, expect } from 'vitest'
import type { NodeDefinition } from '@/stores/nodes'
import {
  BEGIN_MARKER, END_MARKER, README_BEGIN, README_END,
  formatValue, generateNodeDocs, slugOf, type DocCategory,
} from '@/utils/nodeDocs'

function def(over: Partial<NodeDefinition>): NodeDefinition {
  return {
    id: 'n', name: 'N', version: '1.0.0', category: 'math', description: 'Does n.', icon: 'box',
    platforms: ['web', 'electron'], inputs: [], outputs: [], controls: [], ...over,
  }
}

const CATS: DocCategory[] = [
  { id: 'math', label: 'Math', icon: 'calculator', color: '#F59E0B' },
  { id: 'logic', label: 'Logic', icon: 'git-branch', color: '#EF4444' },
]

describe('nodeDocs helpers', () => {
  it('slugs headings the way GitHub anchors them', () => {
    expect(slugOf('Power/Root')).toBe('powerroot')
    expect(slugOf('Delay (Audio)')).toBe('delay-audio')
    expect(slugOf('AI (Local)')).toBe('ai-local')
  })

  it('formats defaults short in code and long ones as a description', () => {
    expect(formatValue(0.5)).toBe('`0.5`')
    expect(formatValue('')).toBe('`""`')
    expect(formatValue('sine')).toBe('`sine`')
    expect(formatValue('a\nb', 'code')).toBe('*(code, 2 lines)*')
    expect(formatValue('x', 'code')).toBe('*(code, 1 line)*')
    expect(formatValue(undefined)).toBe('—')
    expect(formatValue(Array.from({ length: 30 }, (_, i) => i))).toBe('*(30 items)*')
  })
})

describe('generateNodeDocs', () => {
  const add = def({
    id: 'add', name: 'Add', description: 'Add two numbers.',
    inputs: [{ id: 'a', type: 'number', label: 'A', description: 'First' }],
    outputs: [{ id: 'result', type: 'number', label: 'Result' }],
    controls: [
      { id: 'mode', type: 'select', label: 'Mode', default: 'sum', props: { options: ['sum', '--- More ---', 'avg'] } },
      { id: 'k', type: 'slider', label: 'K', default: 1, props: { min: 0, max: 2, step: 0.1 }, when: { mode: 'avg' } },
    ],
    info: { overview: 'Adds.', tips: ['Wire two numbers.'], pairsWith: ['not', 'gone'] },
  })
  const not = def({ id: 'not', name: 'Not', category: 'logic', description: 'Invert.' })

  it('renders ports, controls with ranges and when, and cross-file links', () => {
    const { files } = generateNodeDocs({ nodes: [{ definition: add }, { definition: not }], categories: CATS, files: {} })
    const math = files['math.md']
    expect(math).toContain('| `a` | `number` | A: First |')
    expect(math).toContain('| `mode` | `select` | `sum` | `sum`, `avg` | Mode |')
    expect(math).toContain('| `k` | `slider` | `1` | 0 – 2, step 0.1 | K Shown when `mode` is `avg`. |')
    expect(math).toContain('**Works well with:** [Not](./logic.md#not), `gone`')
    expect(math.indexOf(BEGIN_MARKER)).toBeGreaterThan(math.indexOf('# Math Category'))
    expect(math.trimEnd().endsWith(END_MARKER)).toBe(true)
  })

  it('keeps text that looks like an HTML tag, outside code', () => {
    const pattern = def({
      id: 'pattern', name: 'Pattern', description: 'Plays <a b>.',
      controls: [{ id: 'p', type: 'text', label: 'P', default: '', description: '<c4 e4> takes turns, 1 < 2, `<x>`' }],
      info: { overview: '<> alternates: <a b>.', tips: ['Try "<a b>".'], pairsWith: [] },
    })
    const math = generateNodeDocs({ nodes: [{ definition: pattern }], categories: CATS, files: {} }).files['math.md']
    expect(math).toContain('\nPlays \\<a b>.\n')
    expect(math).toContain('\n<> alternates: \\<a b>.\n')
    expect(math).toContain('- Try "\\<a b>".')
    expect(math).toContain('| P: \\<c4 e4> takes turns, 1 < 2, `<x>` |')
  })

  it('adopts a hand-written file: keeps intro and outro, turns extra subsections into notes, drops the rest', () => {
    const legacy = [
      '# Math\n\n> Numbers.\n\n---\n\n',
      '## Add\n\nOld text.\n\n| Property | Value |\n|---|---|\n| **ID** | `add` |\n\n### Inputs\nold\n\n### Implementation\n`a + b`\n\n---\n\n',
      '## Webcam\n\n| **ID** | `not` |\n\n### Implementation\nMoved node.\n\n---\n\n',
      '## Usage Examples\n\nWire things.\n',
    ].join('')
    const { files } = generateNodeDocs({ nodes: [{ definition: add }, { definition: not }], categories: CATS, files: { 'math.md': legacy } })
    const math = files['math.md']
    expect(math.startsWith('# Math\n\n> Numbers.')).toBe(true)
    expect(math).toContain('<!-- notes: add -->\n### Implementation\n`a + b`\n<!-- /notes -->')
    expect(math).not.toContain('Old text.')
    expect(math.indexOf('## Usage Examples')).toBeGreaterThan(math.indexOf(END_MARKER))
    // The node documented in the wrong file takes its notes to its own category.
    expect(files['logic.md']).toContain('<!-- notes: not -->\n### Implementation\nMoved node.\n<!-- /notes -->')
    expect(math).not.toContain('Moved node.')
  })

  it('is stable: regenerating its own output changes nothing, and notes survive', () => {
    const first = generateNodeDocs({ nodes: [{ definition: add }], categories: CATS, files: {} }).files['math.md']
    const withNotes = first.replace('---\n' + END_MARKER, '<!-- notes: add -->\nKeep me.\n<!-- /notes -->\n\n---\n' + END_MARKER)
    expect(withNotes).not.toBe(first)
    const second = generateNodeDocs({ nodes: [{ definition: add }], categories: CATS, files: { 'math.md': withNotes } }).files['math.md']
    expect(second).toContain('<!-- notes: add -->\nKeep me.\n<!-- /notes -->')
    const third = generateNodeDocs({ nodes: [{ definition: add }], categories: CATS, files: { 'math.md': second } }).files['math.md']
    expect(third).toBe(second)
  })

  it('warns about notes for a node that no longer exists', () => {
    const file = `# Math\n\n${BEGIN_MARKER}\n\n<!-- notes: removed -->\nx\n<!-- /notes -->\n${END_MARKER}\n`
    const { warnings } = generateNodeDocs({ nodes: [{ definition: add }], categories: CATS, files: { 'math.md': file } })
    expect(warnings).toEqual(['notes for unknown node "removed" dropped'])
  })

  it('writes the README catalog between its markers with counts and the category blurbs', () => {
    const readme = `# Ref\n\n${README_BEGIN}\nold\n${README_END}\n\n## Tail\n`
    const { files } = generateNodeDocs({
      nodes: [{ definition: add }, { definition: not }],
      categories: CATS,
      files: { 'README.md': readme, 'math.md': '# Math\n\n> Numbers.\n\n| **ID** | `add` |\n' },
    })
    expect(files['README.md']).toContain('| [Math](./math.md) | 1 | Numbers. |')
    expect(files['README.md']).toContain('**Total: 2 nodes in 2 categories.**')
    expect(files['README.md']).toContain('| [Not](./logic.md#not) | Invert. |')
    expect(files['README.md']).not.toContain('old')
    expect(files['README.md'].endsWith('## Tail\n')).toBe(true)
  })
})
