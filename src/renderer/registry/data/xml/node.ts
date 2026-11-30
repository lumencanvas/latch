import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { formatLib, formatLoadError, memo, parseXml, writeXml, type MemoSlot, type Result } from '@/services/data/formats'

/** Per node: the last parse and write. */
export const xmlState = defineNodeState<{ read: MemoSlot<Result<unknown>>; write: MemoSlot<Result<string>> }>({ label: 'xml' })

const definition: NodeDefinition = {
  id: 'xml',
  name: 'XML',
  version: '1.0.0',
  category: 'data',
  description: 'Reads XML (RSS feeds, SVG, config files) into data, or writes data as XML.',
  icon: 'code-xml',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'text', type: 'string', label: 'XML text' },
    { id: 'data', type: 'data', label: 'Data to write' },
  ],
  outputs: [
    { id: 'data', type: 'data', label: 'Data', description: 'Elements as nested objects; attributes as @name, text beside them as #text' },
    { id: 'text', type: 'string', label: 'XML out' },
    { id: 'error', type: 'string', label: 'Error', description: 'What is wrong with the XML, with its line' },
  ],
  controls: [
    { id: 'text', type: 'text', label: 'XML text', default: '', props: { multiline: true, placeholder: '<item id="1">hello</item>' } },
    { id: 'pretty', type: 'toggle', label: 'Indent output', default: true },
  ],
  tags: ['xml', 'rss', 'atom', 'feed', 'svg', 'parse', 'markup', 'data'],
  info: {
    overview:
      'Turns XML into nested data and back. Each element becomes a key; repeated elements become an array; attributes appear as @name and an element\'s own text as #text (or the value itself when it has no attributes). Good for RSS and Atom feeds, SVG files and the config formats of other tools.',
    tips: [
      'An RSS feed from HTTP Request: data.rss.channel.item is the list of posts.',
      'Object Get with a path like rss.channel.item.0.title picks one value out.',
      'Numbers in attributes come out as numbers.',
    ],
    pairsWith: ['http-request', 'object-get', 'array-get'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const s = xmlState.getOrCreate(ctx.nodeId, () => ({ read: {}, write: {} }))
  const lib = formatLib('xml')
  const out = new Map<string, unknown>([['data', null], ['text', ''], ['error', formatLoadError('xml') ?? '']])
  if (!lib) return out
  let error = ''
  const text = ctx.str('text', '')
  if (text.trim()) {
    const r = memo(s.read, [text], () => parseXml(lib, text))
    out.set('data', r.value)
    error = r.error ?? ''
  }
  const data = ctx.inputs.get('data')
  if (data !== undefined && data !== null) {
    const pretty = ctx.bool('pretty', true)
    const w = memo(s.write, [data, pretty], () => writeXml(lib, data, pretty))
    out.set('text', w.value)
    error ||= w.error ?? ''
  }
  return out.set('error', error)
}

export default defineNode({ definition, executor })
