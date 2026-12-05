import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { openFile, openedFile, preloadFileAccess, reloadFile } from '@/services/files/fileAccess'

/** Per node: the file version last announced (Loaded fires once per load). The file itself stays open across Stop. */
export const fileOpenState = defineNodeState<{ version: number; reloading: boolean }>({ label: 'file-open' })

const definition: NodeDefinition = {
  id: 'file-open',
  name: 'Open File',
  version: '1.0.0',
  category: 'inputs',
  alsoIn: ['data'],
  description: 'Opens a file from your computer as text, JSON, bytes or a URL.',
  icon: 'file-input',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'reload', type: 'trigger', label: 'Reload', description: 'Read the file again, e.g. after editing it (Chrome, Edge, desktop app)' },
  ],
  outputs: [
    { id: 'text', type: 'string', label: 'Text', description: 'The contents as text (files up to 16 MB)' },
    { id: 'json', type: 'data', label: 'JSON', description: 'The contents parsed as JSON, when they are JSON' },
    { id: 'bytes', type: 'data', label: 'Bytes', description: 'The raw bytes (files up to 64 MB)' },
    { id: 'url', type: 'string', label: 'URL', description: 'A link to the file for Audio Player, Video Player or image nodes' },
    { id: 'name', type: 'string', label: 'Name' },
    { id: 'size', type: 'number', label: 'Size (bytes)' },
    { id: 'loaded', type: 'trigger', label: 'Loaded', description: 'Fires when a file has been read' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'accept', type: 'text', label: 'File Types', default: '', description: 'Extensions to offer, e.g. .csv .json .txt (empty: any file)', props: { placeholder: '.csv .json' } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'open', label: 'Open file…' }] },
      { widgets: [{ type: 'readout', bind: 'name', source: 'output', label: 'File' }] },
      { widgets: [{ type: 'text', bind: 'accept', label: 'Types' }] },
    ],
  },
  tags: ['file', 'open', 'load', 'import', 'read', 'upload', 'csv', 'json', 'text', 'disk'],
  info: {
    overview:
      'Opens a file you pick from your computer and gives you its contents: Text, JSON (when it is JSON), raw Bytes, and a URL that players and image nodes can load. Reload reads it again after you edit it elsewhere. The file stays open while the flow runs and across Stop; a saved flow doesn\'t keep it, so pick it again after reopening the flow.',
    tips: [
      'Text into CSV or YAML reads a spreadsheet or settings file from disk.',
      'URL into Audio Player plays a sound file from your computer.',
      'A Keyboard key into Reload re-reads a file you are editing in another app.',
    ],
    pairsWith: ['csv', 'yaml', 'audio-player', 'file-save', 'split'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const s = fileOpenState.getOrCreate(ctx.nodeId, () => ({ version: 0, reloading: false }))
  preloadFileAccess()
  if (ctx.trig('reload') && !s.reloading) {
    s.reloading = true
    void reloadFile(ctx.nodeId).finally(() => { s.reloading = false })
  }
  const f = openedFile(ctx.nodeId)
  const fresh = !!f && f.version !== s.version
  if (f) s.version = f.version
  return new Map<string, unknown>([
    ['text', f?.text ?? ''],
    ['json', f?.json ?? null],
    ['bytes', f?.bytes ?? null],
    ['url', f?.url ?? ''],
    ['name', f?.name ?? ''],
    ['size', f?.size ?? 0],
    ['loaded', fresh ? TRIGGER : 0],
    ['error', f?.error ?? ''],
  ])
}

export default defineNode({
  definition,
  executor,
  actions: {
    open: async (nodeId, controls) => {
      const f = await openFile(nodeId, String(controls?.accept ?? ''))
      if (!f) return 'No file chosen'
      return `Opened ${f.name}${f.size > 16 * 1024 * 1024 ? ' (too big to read as text: use the URL)' : ''}`
    },
  },
})
