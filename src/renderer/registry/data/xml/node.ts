import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'xml',
  name: 'XML',
  version: '1.0.0',
  category: 'data',
  description: 'Reads XML (RSS feeds, SVG, config files) into data, or writes data as XML.',
  icon: 'code-xml',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'text', type: 'string', label: 'XML Text' },
    { id: 'data', type: 'data', label: 'Data to Write' },
  ],
  outputs: [
    { id: 'data', type: 'data', label: 'Data', description: 'Elements as nested objects; attributes as @name, text beside them as #text' },
    { id: 'text', type: 'string', label: 'XML Out' },
    { id: 'error', type: 'string', label: 'Error', description: 'What is wrong with the XML, with its line' },
  ],
  controls: [
    { id: 'text', type: 'text', label: 'XML Text', default: '', props: { multiline: true, placeholder: '<item id="1">hello</item>' } },
    { id: 'pretty', type: 'toggle', label: 'Indent Output', default: true },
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
    pairsWith: ['http-request', 'object-get', 'split'],
  },
}

export default defineNode({ definition })
