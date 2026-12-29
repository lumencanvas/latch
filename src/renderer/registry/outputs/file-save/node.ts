import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { canSaveInPlace, chooseAndSave, chooseTarget, latestSave, toBlob } from '@/services/files/fileAccess'

const definition: NodeDefinition = {
  id: 'file-save',
  name: 'Save File',
  version: '1.0.0',
  category: 'outputs',
  alsoIn: ['data'],
  description: 'Saves data to a file: in place, to a file you chose, or as a download.',
  icon: 'file-down',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'data', type: 'any', label: 'Data', description: 'Text, bytes, or any data (written as JSON)' },
    { id: 'save', type: 'trigger', label: 'Save', description: 'Write Data now' },
  ],
  outputs: [
    { id: 'done', type: 'trigger', label: 'Saved', description: 'Fires when a save has been written' },
    { id: 'file', type: 'string', label: 'File', description: 'Where it saves' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'fileName', type: 'text', label: 'File Name', default: 'latch-data.json' },
    { id: 'format', type: 'select', label: 'Write as', default: 'auto', props: { options: [{ value: 'auto', label: 'Automatic' }, { value: 'text', label: 'Text' }, { value: 'json', label: 'JSON' }] } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'choose', label: 'Choose file…' }] },
      { widgets: [{ type: 'readout', bind: 'file', source: 'output', label: 'File' }] },
      { widgets: [{ type: 'text', bind: 'fileName', label: 'Name' }] },
      { widgets: [{ type: 'select', bind: 'format', label: 'As' }] },
    ],
  },
  tags: ['file', 'save', 'write', 'export', 'download', 'disk', 'json', 'csv', 'log'],
  info: {
    overview:
      'Writes Data to a file each time Save fires. Press Choose file… once to pick where (it saves there straight away), and every Save after writes that same file in place, in Chrome, Edge and the desktop app; there, Save does nothing until a file is chosen. In browsers that can\'t write files (Firefox, Safari), each Save downloads a copy instead. Text is written as text, bytes as bytes, anything else as JSON.',
    tips: [
      'CSV\'s CSV out into Data and a button into Save exports a table.',
      'A Metronome into Save keeps a file up to date while the flow runs.',
      'Only the file you chose is ever written: a flow can\'t pick a location by itself.',
    ],
    pairsWith: ['file-open', 'csv', 'json-stringify', 'join'],
  },
}

export default defineNode({
  definition,
  actions: {
    choose: async (nodeId, controls) => {
      const name = String(controls?.fileName ?? 'latch-data.json').trim() || 'latch-data.json'
      const f = String(controls?.format ?? 'auto')
      const cur = latestSave(nodeId)
      // No Data yet (chosen before Play): just remember the file; nothing is written (an existing
      // file keeps its contents) until the first Save.
      if (cur?.data === undefined) {
        const t = await chooseTarget(nodeId, name)
        return t ? `Will save to ${t.name}` : canSaveInPlace() ? 'No file chosen' : 'Nothing to save yet: this browser downloads each Save'
      }
      const t = await chooseAndSave(nodeId, toBlob(cur.data, f === 'text' || f === 'json' ? f : 'auto'), name)
      if (!t) return 'No file chosen'
      return t.handle ? `Saving to ${t.name}` : `Downloaded ${t.name} (this browser can't save in place)`
    },
  },
})
