import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'csv',
  name: 'CSV',
  version: '1.0.0',
  category: 'data',
  description: 'Reads spreadsheet text (CSV) into rows, or writes rows out as CSV.',
  icon: 'table',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'text', type: 'string', label: 'CSV Text', description: 'Text to read (from HTTP Request, or pasted into the control)' },
    { id: 'data', type: 'array', label: 'Rows to Write', description: 'An array of objects (or of arrays) to turn into CSV' },
  ],
  outputs: [
    { id: 'rows', type: 'array', label: 'Rows', description: 'One object per row (keyed by the header), or one array per row without a header' },
    { id: 'columns', type: 'array', label: 'Columns', description: 'The header\'s column names' },
    { id: 'count', type: 'number', label: 'Row Count' },
    { id: 'text', type: 'string', label: 'CSV Out', description: 'Rows to write, as CSV text' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'text', type: 'text', label: 'CSV Text', default: '', props: { multiline: true, placeholder: 'name,score\nada,3' } },
    { id: 'header', type: 'toggle', label: 'First Row is a Header', default: true },
    { id: 'typed', type: 'toggle', label: 'Numbers as Numbers', default: true, description: 'Turn 42 and true into values instead of text' },
    { id: 'delimiter', type: 'text', label: 'Separator', default: '', description: 'Empty guesses (comma, tab, semicolon…)', props: { placeholder: 'auto' } },
  ],
  tags: ['csv', 'tsv', 'spreadsheet', 'table', 'rows', 'parse', 'papaparse', 'excel', 'data'],
  info: {
    overview:
      'Reads CSV (spreadsheet text) into rows you can index, filter and map, and writes rows back out as CSV. With a header row, each row is an object keyed by column name (row.score); without, an array. Feed it text from HTTP Request, or paste it into the control. Wire an array of objects into Rows to write to get CSV out.',
    tips: [
      'Rows into Split steps through a table, one row per frame or per Next trigger.',
      'Exported from Excel or Sheets as CSV, a table drops straight in.',
      'A tab-separated file guesses the separator by itself; set it if a file confuses it.',
    ],
    pairsWith: ['http-request', 'split', 'array-get', 'json-stringify'],
  },
}

export default defineNode({ definition })
