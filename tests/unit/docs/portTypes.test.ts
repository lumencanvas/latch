import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { dataTypeMeta, type DataType } from '@/stores/nodes'
import { areTypesCompatible } from '@/utils/connections'

/** docs/nodes/node-types.md lists every port type, and what each can be wired into. */
const page = readFileSync(resolve(__dirname, '../../../docs/nodes/node-types.md'), 'utf8')
const rows = page.slice(0, page.indexOf('## Controls')).split('\n').filter((l) => /^\| `/.test(l)).map((l) => l.split('|').map((c) => c.trim()))
const types = Object.keys(dataTypeMeta) as DataType[]

describe('the port types page', () => {
  it('has each type once', () => {
    expect(rows.map(([, type]) => type.replace(/`/g, '')).sort()).toEqual([...types].sort())
  })

  it('says which wires are dotted or dashed', () => {
    for (const [, type, look] of rows) {
      const { lineStyle } = dataTypeMeta[type.replace(/`/g, '') as DataType]
      expect([type, /dotted|dashed/.exec(look)?.[0] ?? 'solid']).toEqual([type, lineStyle])
    }
  })

  it('says what each goes into', () => {
    for (const [, cell, , , into] of rows) {
      const type = cell.replace(/`/g, '') as DataType
      if (type === 'any') continue // into everything, as the page says
      const really = types.filter((t) => t !== type && t !== 'any' && areTypesCompatible(type, t)).sort()
      expect([type, [...into.matchAll(/`(\w+)`/g)].map(([, t]) => t).sort()]).toEqual([type, really])
    }
  })
})
