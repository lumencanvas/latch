/**
 * Records `canvasTextCases.ts` as Chrome measures it, into `native/defs/canvas-text.json`, which
 * `native/crates/latch-canvas` is checked on. Not part of the app or of `vitest`: happy-dom's
 * canvas has no text.
 *
 * 1. `node tests/pixels/receiver.mjs native/defs` (port 5298)
 * 2. `npx vite --port 5311 --strictPort`, open the app, and in its console:
 *    `(await import('/tests/chrome/canvasText.ts')).run()`
 * 3. `cd native && cargo test -p latch-canvas`
 *
 * Fonts: each case sets its font on a fresh context after `document.fonts.ready`, so a web font
 * the app loads can't stand in for a system one (the app loads none a case names).
 */
import { FONT_STRINGS, TEXT_CASES } from './canvasTextCases'

const RECEIVER = 'http://127.0.0.1:5298/put?name='
const FIELDS = [
  'width', 'actualBoundingBoxLeft', 'actualBoundingBoxRight', 'actualBoundingBoxAscent', 'actualBoundingBoxDescent',
  'fontBoundingBoxAscent', 'fontBoundingBoxDescent', 'emHeightAscent', 'emHeightDescent', 'hangingBaseline',
  'alphabeticBaseline', 'ideographicBaseline',
] as const

function context(): CanvasRenderingContext2D {
  const c = document.createElement('canvas')
  c.width = 640
  c.height = 480
  return c.getContext('2d')!
}

export async function run(): Promise<string> {
  await document.fonts.ready
  // A font set over a sentinel: read back as the sentinel when it isn't taken.
  const SENTINEL = '7px serif'
  const fonts = FONT_STRINGS.map((font) => {
    const g = context()
    g.font = SENTINEL
    g.font = font
    return { font, taken: g.font !== SENTINEL || font === SENTINEL, read: g.font }
  })
  const cases = TEXT_CASES.map((c) => {
    const g = context()
    g.font = c.font
    if (c.baseline) g.textBaseline = c.baseline
    if (c.align) g.textAlign = c.align
    const m = g.measureText(c.text)
    return { ...c, read: g.font, metrics: Object.fromEntries(FIELDS.map((f) => [f, m[f]])) }
  })
  const chrome = /Chrome\/[\d.]+/.exec(navigator.userAgent)?.[0] ?? navigator.userAgent
  const os = /\(([^)]*)\)/.exec(navigator.userAgent)?.[1] ?? ''
  const lines = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join(',\n')
  const body = `{\n"chrome": ${JSON.stringify(chrome)},\n"os": ${JSON.stringify(os)},\n"fonts": [\n${lines(fonts)}\n],\n"cases": [\n${lines(cases)}\n]\n}\n`
  const res = await fetch(`${RECEIVER}canvas-text.json`, { method: 'POST', body })
  if (!res.ok) throw new Error(`the receiver answered ${res.status}`)
  return `${fonts.length} fonts and ${cases.length} measures from ${chrome}`
}
