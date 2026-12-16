// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { HTML_SELECT_CASES } from '../../chrome/htmlSelectCases'

/**
 * Tables recorded in Chrome for the native core to be checked on, where happy-dom can't stand in
 * for Chrome (tests/chrome/). Recording needs Chrome, so this only checks each table was recorded
 * from the cases as they are now: a failure means the cases changed without the table. Record it
 * again as the harness's header says, and commit it.
 */
const ROOT = resolve(__dirname, '../../..')

describe('tables recorded in Chrome', () => {
  it('native/defs/html-select.json holds every HTML Select case', () => {
    const table = JSON.parse(readFileSync(resolve(ROOT, 'native/defs/html-select.json'), 'utf8')) as {
      chrome: string
      cases: Array<{ html: string; selector: string; attribute: string }>
    }
    expect(table.chrome).toMatch(/^Chrome\//)
    const recorded = table.cases.map(({ html, selector, attribute }) => ({ html, selector, attribute }))
    expect(recorded, 'record tests/chrome/htmlSelect.ts again').toEqual(HTML_SELECT_CASES)
  })
})
