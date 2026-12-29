// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { HTML_SELECT_CASES } from '../../chrome/htmlSelectCases'
import { CANVAS_COLOR_CASES } from '../../chrome/canvasColorCases'
import { CANVAS_PIXEL_CASES } from '../../chrome/canvasPixelCases'
import { FONT_STRINGS, TEXT_CASES } from '../../chrome/canvasTextCases'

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

  it('native/defs/canvas-colors.json holds every canvas colour case', () => {
    const table = JSON.parse(readFileSync(resolve(ROOT, 'native/defs/canvas-colors.json'), 'utf8')) as {
      chrome: string
      cases: Array<{ color: string }>
    }
    expect(table.chrome).toMatch(/^Chrome\//)
    expect(table.cases.map((c) => c.color), 'record tests/chrome/canvasColors.ts again').toEqual(CANVAS_COLOR_CASES)
  })

  it('native/defs/canvas-pixels/ holds a picture of every canvas case', () => {
    const dir = resolve(ROOT, 'native/defs/canvas-pixels')
    const table = JSON.parse(readFileSync(resolve(dir, 'cases.json'), 'utf8')) as { chrome: string; cases: unknown[] }
    expect(table.chrome).toMatch(/^Chrome\//)
    // JSON as the page wrote it (no NaN or undefined in a case, so it reads back the same).
    expect(table.cases, 'record tests/chrome/canvasPixels.ts again').toEqual(JSON.parse(JSON.stringify(CANVAS_PIXEL_CASES)))
    const pictures = CANVAS_PIXEL_CASES.flatMap((c) => [`${c.name}.png`, ...Object.keys(c.images ?? {}).map((id) => `${c.name}.${id}.png`)])
    expect(pictures.filter((p) => !existsSync(resolve(dir, p)))).toEqual([])
  })

  it('native/defs/canvas-text.json holds every font string and text case', () => {
    const table = JSON.parse(readFileSync(resolve(ROOT, 'native/defs/canvas-text.json'), 'utf8')) as {
      chrome: string
      fonts: Array<{ font: string }>
      cases: Array<{ font: string; text: string; baseline?: string; align?: string }>
    }
    expect(table.chrome).toMatch(/^Chrome\//)
    const again = 'record tests/chrome/canvasText.ts again'
    expect(table.fonts.map((f) => f.font), again).toEqual(FONT_STRINGS)
    const recorded = table.cases.map(({ font, text, baseline, align }) => ({ font, text, baseline, align }))
    expect(JSON.parse(JSON.stringify(recorded)), again).toEqual(JSON.parse(JSON.stringify(TEXT_CASES)))
  })
})
