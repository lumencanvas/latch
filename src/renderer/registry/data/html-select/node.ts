import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { memo, selectHtml, type MemoSlot, type Result } from '@/services/data/formats'

/** Per node: the last selection, redone only when the page or selector changes. */
export const htmlSelectState = defineNodeState<MemoSlot<Result<string[]>>>({ label: 'html-select' })

const definition: NodeDefinition = {
  id: 'html-select',
  name: 'HTML Select',
  version: '1.0.0',
  category: 'data',
  description: 'Picks text or links out of a web page with a CSS selector.',
  icon: 'mouse-pointer-square-dashed',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'html', type: 'string', label: 'HTML', description: 'A page\'s HTML (from HTTP Request)' },
    { id: 'selector', type: 'string', label: 'Selector' },
  ],
  outputs: [
    { id: 'first', type: 'string', label: 'First match' },
    { id: 'all', type: 'array', label: 'All matches' },
    { id: 'count', type: 'number', label: 'Count' },
    { id: 'error', type: 'string', label: 'Error', description: 'Set when the selector is not valid CSS' },
  ],
  controls: [
    { id: 'selector', type: 'text', label: 'Selector', default: 'h1', description: 'Any CSS selector: h2, .price, a[href], #news li', props: { placeholder: 'h2.title' } },
    { id: 'attribute', type: 'text', label: 'Attribute', default: '', description: 'Take this attribute (href, src) instead of the text', props: { placeholder: 'text' } },
  ],
  tags: ['html', 'scrape', 'selector', 'css', 'query', 'dom', 'web page', 'links', 'data'],
  info: {
    overview:
      'Finds elements in a web page\'s HTML with a CSS selector (the same ones stylesheets use) and gives you their text, or an attribute such as a link\'s href. The page is only read, never run: its scripts don\'t execute and nothing in it loads.',
    tips: [
      'HTTP Request (as text) into HTML; "h2 a" with attribute href lists the headline links.',
      'Many sites block requests from other origins; a site\'s RSS feed through XML is often easier.',
      'Array Get with an index picks one match out of All matches.',
    ],
    pairsWith: ['http-request', 'array-get', 'xml', 'monitor'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const slot = htmlSelectState.getOrCreate(ctx.nodeId, () => ({}))
  const html = ctx.str('html', '')
  const selector = ctx.str('selector', 'h1')
  const attribute = ctx.str('attribute', '')
  const r = html ? memo(slot, [html, selector, attribute], () => selectHtml(html, selector, attribute)) : { value: [], error: null }
  return new Map<string, unknown>([
    ['first', r.value[0] ?? ''],
    ['all', r.value],
    ['count', r.value.length],
    ['error', r.error ?? ''],
  ])
}

export default defineNode({ definition, executor })
