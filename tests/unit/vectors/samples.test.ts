/**
 * The app's samples (services/assets/samples.ts) by id, each its file on the site: the table
 * native/crates/latch-core/src/samples.json, which a native host answers a `sample:` id from as
 * the app does (`getAssetUrl`: a sample this browser hasn't kept is read from the site). Checked
 * against the app's list; `LATCH_WRITE_SAMPLES=1` writes it instead (after adding a sample).
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { SAMPLES } from '@/services/assets/samples'

const TABLE = path.resolve(__dirname, '../../../native/crates/latch-core/src/samples.json')

describe('native samples table', () => {
  it('is the app’s samples, by id', () => {
    const table = Object.fromEntries(SAMPLES.map((s) => [s.id, s.file]))
    if (process.env.LATCH_WRITE_SAMPLES) fs.writeFileSync(TABLE, JSON.stringify(table, null, 2) + '\n')
    expect(JSON.parse(fs.readFileSync(TABLE, 'utf8'))).toEqual(table)
  })
})
