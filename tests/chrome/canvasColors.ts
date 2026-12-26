/**
 * Records how Chrome's 2D canvas reads colours (`canvasColorCases.ts`) as
 * `native/defs/canvas-colors.json`, which `native/crates/latch-canvas` is checked on. Not part of
 * the app or of `vitest`: happy-dom's canvas has no colours.
 *
 * 1. `node tests/pixels/receiver.mjs native/defs` (port 5298; writes what the page posts)
 * 2. `npx vite --port 5311 --strictPort`, open the app, and in its console:
 *    `(await import('/tests/chrome/canvasColors.ts')).run()`
 * 3. `cd native && cargo test -p latch-canvas`
 *
 * For each string: whether `fillStyle` took it (it's set over a sentinel and read back), what it
 * reads back as, and the pixel a `fillRect` with it leaves on a fresh canvas the overlays' size, as
 * `getImageData` gives it (unpremultiplied RGBA). One case per line, so a diff shows what changed.
 */
import { CANVAS_COLOR_CASES } from './canvasColorCases'

const RECEIVER = 'http://127.0.0.1:5298/put?name='
/** A colour no case is: a case that reads back as this left `fillStyle` alone. */
const SENTINEL = '#123457'

export async function run(): Promise<string> {
  const lines = CANVAS_COLOR_CASES.map((color) => {
    // A canvas the overlays' size, made as they make theirs, so Chrome draws it as it draws theirs.
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 480
    const g = canvas.getContext('2d')!
    g.fillStyle = SENTINEL
    g.fillStyle = color
    const read = g.fillStyle
    const taken = read !== SENTINEL
    g.fillRect(0, 0, 4, 4)
    const pixel = [...g.getImageData(1, 1, 1, 1).data]
    return JSON.stringify({ color, taken, read: String(read), pixel })
  })
  const chrome = /Chrome\/[\d.]+/.exec(navigator.userAgent)?.[0] ?? navigator.userAgent
  const os = /\(([^)]*)\)/.exec(navigator.userAgent)?.[1] ?? ''
  const scheme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  const text = `{\n"chrome": ${JSON.stringify(chrome)},\n"os": ${JSON.stringify(os)},\n"scheme": ${JSON.stringify(scheme)},\n"cases": [\n${lines.join(',\n')}\n]\n}\n`
  const res = await fetch(`${RECEIVER}canvas-colors.json`, { method: 'POST', body: text })
  if (!res.ok) throw new Error(`the receiver answered ${res.status}`)
  return `${lines.length} colours from ${chrome}`
}
