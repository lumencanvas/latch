import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { formatLib, formatLoadError, memo, parseCsv, writeCsv, type MemoSlot, type Result } from '@/services/data/formats'

/** Per node: the last parse and write, so unchanged input isn't redone every frame. */
export const csvState = defineNodeState<{ read: MemoSlot<Result<{ rows: unknown[]; columns: string[] }>>; write: MemoSlot<Result<string>> }>({ label: 'csv' })

const definition: NodeDefinition = {
  id: 'csv',
  name: 'CSV',
  version: '1.0.0',
  category: 'data',
  description: 'Reads spreadsheet text (CSV) into rows, or writes rows out as CSV.',
  icon: 'table',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'text', type: 'string', label: 'CSV text', description: 'Text to read (from HTTP Request, or pasted into the control)' },
    { id: 'data', type: 'array', label: 'Rows to write', description: 'An array of objects (or of arrays) to turn into CSV' },
  ],
  outputs: [
    { id: 'rows', type: 'array', label: 'Rows', description: 'One object per row (keyed by the header), or one array per row without a header' },
    { id: 'columns', type: 'array', label: 'Columns', description: 'The header\'s column names' },
    { id: 'count', type: 'number', label: 'Row count' },
    { id: 'text', type: 'string', label: 'CSV out', description: 'Rows to write, as CSV text' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'text', type: 'text', label: 'CSV text', default: '', props: { multiline: true, placeholder: 'name,score\nada,3' } },
    { id: 'header', type: 'toggle', label: 'First row is a header', default: true },
    { id: 'typed', type: 'toggle', label: 'Numbers as numbers', default: true, description: 'Turn 42 and true into values instead of text' },
    { id: 'delimiter', type: 'text', label: 'Separator', default: '', description: 'Empty guesses (comma, tab, semicolon…)', props: { placeholder: 'auto' } },
  ],
  tags: ['csv', 'tsv', 'spreadsheet', 'table', 'rows', 'parse', 'papaparse', 'excel', 'data'],
  info: {
    overview:
      'Reads CSV (spreadsheet text) into rows you can index, filter and map, and writes rows back out as CSV. With a header row, each row is an object keyed by column name (row.score); without, an array. Feed it text from HTTP Request, or paste it into the control. Wire an array of objects into Rows to write to get CSV out.',
    tips: [
      'Array Get with a row number picks one row; Object Get then picks a column.',
      'Exported from Excel or Sheets as CSV, a table drops straight in.',
      'A tab-separated file guesses the separator by itself; set it if a file confuses it.',
    ],
    pairsWith: ['http-request', 'array-get', 'array-length', 'json-stringify'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const s = csvState.getOrCreate(ctx.nodeId, () => ({ read: {}, write: {} }))
  const lib = formatLib('csv')
  const out = new Map<string, unknown>([['rows', []], ['columns', []], ['count', 0], ['text', ''], ['error', formatLoadError('csv') ?? '']])
  if (!lib) return out
  const header = ctx.bool('header', true)
  const delimiter = ctx.str('delimiter', '')
  const text = ctx.str('text', '')
  let error = ''
  if (text) {
    const typed = ctx.bool('typed', true)
    const r = memo(s.read, [text, header, typed, delimiter], () => parseCsv(lib, text, { header, typed, delimiter }))
    out.set('rows', r.value.rows).set('columns', r.value.columns).set('count', r.value.rows.length)
    error = r.error ?? ''
  }
  const data = ctx.inputs.get('data')
  if (data !== undefined && data !== null) {
    const w = memo(s.write, [data, header, delimiter], () => writeCsv(lib, data, { header, delimiter }))
    out.set('text', w.value)
    error ||= w.error ?? ''
  }
  return out.set('error', error)
}

export default defineNode({ definition, executor })
