import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'yaml',
  name: 'YAML',
  version: '1.0.0',
  category: 'data',
  description: 'Reads YAML (the readable config format) into data, or writes data as YAML.',
  icon: 'file-text',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'text', type: 'string', label: 'YAML Text' },
    { id: 'data', type: 'data', label: 'Data to Write' },
  ],
  outputs: [
    { id: 'data', type: 'data', label: 'Data' },
    { id: 'text', type: 'string', label: 'YAML Out' },
    { id: 'error', type: 'string', label: 'Error', description: 'What is wrong with the YAML, with its line' },
  ],
  controls: [
    { id: 'text', type: 'text', label: 'YAML Text', default: '', props: { multiline: true, placeholder: 'speed: 2\ncolors: [red, blue]' } },
  ],
  tags: ['yaml', 'yml', 'config', 'settings', 'parse', 'data'],
  info: {
    overview:
      'Turns YAML into data and back. YAML is the indented, human-friendly format used for settings and show files: a handy way to keep a set of cues, colours or parameters as text you can read and edit. Mistakes are reported with their line.',
    tips: [
      'Keep a show\'s settings in a YAML text control and read values out with Object Get.',
      'Data into Data to write gives YAML text to copy or send.',
      'Anything JSON can say, YAML can too, more readably.',
    ],
    pairsWith: ['object-get', 'json-parse', 'json-stringify'],
  },
}

export default defineNode({ definition })
