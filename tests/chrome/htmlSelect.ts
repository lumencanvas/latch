/**
 * Records HTML Select's cases (`htmlSelectCases.ts`) in Chrome, through the app's own
 * `selectHtml`, as `native/defs/html-select.json`, which `native/crates/latch-html` is checked on.
 * Not part of the app or of `vitest`: happy-dom's parser and selectors are not Chrome's.
 *
 * 1. `node tests/pixels/receiver.mjs native/defs` (port 5298; writes what the page posts)
 * 2. `npx vite --port 5311 --strictPort`, open the app, and in its console:
 *    `(await import('/tests/chrome/htmlSelect.ts')).run()`
 * 3. `cd native && cargo test -p latch-html`
 *
 * One case per line, so a diff shows which results changed between Chrome versions.
 */
import { selectHtml } from '@/services/data/formats'
import { HTML_SELECT_CASES } from './htmlSelectCases'

const RECEIVER = 'http://127.0.0.1:5298/put?name='

export async function run(): Promise<string> {
  const lines = HTML_SELECT_CASES.map((c) => {
    const r = selectHtml(c.html, c.selector, c.attribute)
    return JSON.stringify({ ...c, value: r.value, error: r.error })
  })
  const chrome = /Chrome\/[\d.]+/.exec(navigator.userAgent)?.[0] ?? navigator.userAgent
  const text = `{\n"chrome": ${JSON.stringify(chrome)},\n"cases": [\n${lines.join(',\n')}\n]\n}\n`
  const res = await fetch(`${RECEIVER}html-select.json`, { method: 'POST', body: text })
  if (!res.ok) throw new Error(`the receiver answered ${res.status}`)
  return `${lines.length} cases from ${chrome}`
}
