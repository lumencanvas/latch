import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { chooseAndSave, chooseTarget, latestSave, preloadFileAccess, rememberSave, saveTarget, saveTo, toBlob, type SaveFormat } from '@/services/files/fileAccess'

interface SaveState {
  busy: boolean
  again: boolean
  done: boolean
  error: string | null
}

/** Per node: a write in progress, and whether one finished since the last frame. */
export const fileSaveState = defineNodeState<SaveState>({ label: 'file-save' })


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

const canSaveInPlaceNow = () => typeof window !== 'undefined' && 'showSaveFilePicker' in window

const formatOf = (ctx: ExecutionContext): SaveFormat => {
  const f = ctx.str('format', 'auto')
  return f === 'text' || f === 'json' ? f : 'auto'
}

const executor = (ctx: ExecutionContext) => {
  const s = fileSaveState.getOrCreate(ctx.nodeId, () => ({ busy: false, again: false, done: false, error: null }))
  preloadFileAccess()
  const nodeId = ctx.nodeId
  const fileName = ctx.str('fileName', 'latch-data.json').trim() || 'latch-data.json'
  rememberSave(nodeId, ctx.inputs.get('data'), fileName, formatOf(ctx))
  // Reads Data and the name when the write happens: a Save queued during a write saves the latest.
  const write = () => {
    const cur = latestSave(nodeId)
    s.busy = true
    saveTo(nodeId, toBlob(cur?.data, cur?.format ?? 'auto'), cur?.fileName ?? fileName).then(
      () => {
        s.done = true
        s.error = null
      },
      (e) => { s.error = String((e as Error)?.message ?? e) },
    ).finally(() => {
      s.busy = false
      if (s.again) {
        s.again = false
        write()
      }
    })
  }
  if (ctx.trig('save')) {
    if (s.busy) s.again = true // save once more when this write finishes
    else write()
  }
  const saved = s.done
  s.done = false
  const target = saveTarget(ctx.nodeId)
  return new Map<string, unknown>([
    ['done', saved ? TRIGGER : 0],
    ['file', target ? target.name : canSaveInPlaceNow() ? 'choose a file' : `${fileName} (downloads)`],
    ['error', s.error ?? ''],
  ])
}

export default defineNode({
  definition,
  executor,
  actions: {
    choose: async (nodeId, controls) => {
      const name = String(controls?.fileName ?? 'latch-data.json').trim() || 'latch-data.json'
      const f = String(controls?.format ?? 'auto')
      const cur = latestSave(nodeId)
      // No Data yet (chosen before Play): just remember the file; nothing is written (an existing
      // file keeps its contents) until the first Save.
      if (cur?.data === undefined) {
        const t = await chooseTarget(nodeId, name)
        return t ? `Will save to ${t.name}` : canSaveInPlaceNow() ? 'No file chosen' : 'Nothing to save yet: this browser downloads each Save'
      }
      const t = await chooseAndSave(nodeId, toBlob(cur.data, f === 'text' || f === 'json' ? f : 'auto'), name)
      if (!t) return 'No file chosen'
      return t.handle ? `Saving to ${t.name}` : `Downloaded ${t.name} (this browser can't save in place)`
    },
  },
})
