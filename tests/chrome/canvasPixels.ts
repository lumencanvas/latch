/**
 * Records the 2D canvas pictures in `canvasPixelCases.ts` as Chrome draws them, into
 * `native/defs/canvas-pixels/` (a PNG per case and per source image, and `cases.json`), which
 * `native/crates/latch-canvas` is checked on. Not part of the app or of `vitest`: happy-dom's
 * canvas draws nothing.
 *
 * 1. `node tests/pixels/receiver.mjs native/defs/canvas-pixels` (port 5298)
 * 2. `npx vite --port 5311 --strictPort`, open the app, and in its console:
 *    `(await import('/tests/chrome/canvasPixels.ts')).run()` (or `.run(['name', …])` for some)
 * 3. `cd native && cargo test -p latch-canvas`
 *
 * Each case draws on a fresh canvas made as the overlays make theirs (default attributes, so
 * Chrome draws it on the GPU as it draws theirs), read once at the end with `getImageData`
 * (unpremultiplied). A source image is put on its own canvas with `putImageData`, as the overlays
 * put a texture's pixels, and recorded as Chrome then holds it.
 */
import { CANVAS_PIXEL_CASES, type PixelImage } from './canvasPixelCases'

const RECEIVER = 'http://127.0.0.1:5298/put?name='

function pixels(img: PixelImage): ImageData {
  const d = new ImageData(img.width, img.height)
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4
      if (img.kind === 'card') {
        const v = x < img.width / 2 ? Math.round((y * 255) / (img.height - 1)) : cardRight(x - Math.ceil(img.width / 2), y, img.height)
        d.data.set([v, v, v, 255], i)
      } else if (img.kind === 'gradient') d.data.set([Math.round((x * 255) / (img.width - 1)), Math.round((y * 255) / (img.height - 1)), 128, 255], i)
      else if (img.kind === 'checker') d.data.set(((x >> 1) + (y >> 1)) % 2 ? [255, 40, 40, 255] : [40, 40, 255, 255], i)
      else {
        const r = Math.hypot(x - img.width / 2 + 0.5, y - img.height / 2 + 0.5) / (img.width / 2)
        d.data.set([255, 160, 0, Math.round(255 * Math.max(0, Math.min(1, 1.2 - r)))], i)
      }
    }
  }
  return d
}

/** The test card's right half at (x, y): five bands down, checkers of 1, 2, 3 and 5 pixels, then lines. */
function cardRight(x: number, y: number, height: number): number {
  const band = Math.min(4, Math.floor((y * 5) / height))
  if (band === 4) return x % 4 === 0 || y % 4 === 0 ? 0 : 255
  const cell = [1, 2, 3, 5][band]
  return (Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? 0 : 255
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set([...type].map((c) => c.charCodeAt(0)), 4)
  out.set(data, 8)
  let c = 0xffffffff
  for (const b of out.subarray(4, 8 + data.length)) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8)
  view.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0)
  return out
}

/**
 * A PNG of unpremultiplied RGBA, each row filtered with Sub (a byte less the one a pixel before,
 * which a gradient's rows squeeze well with), read back exactly by the native test.
 */
async function png(width: number, height: number, rgba: Uint8ClampedArray): Promise<Blob> {
  const row = width * 4
  const raw = new Uint8Array((row + 1) * height)
  for (let y = 0; y < height; y++) {
    const at = y * (row + 1)
    raw[at] = 1
    for (let i = 0; i < row; i++) raw[at + 1 + i] = rgba[y * row + i] - (i >= 4 ? rgba[y * row + i - 4] : 0)
  }
  const zipped = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())
  const ihdr = new Uint8Array(13)
  new DataView(ihdr.buffer).setUint32(0, width)
  new DataView(ihdr.buffer).setUint32(4, height)
  ihdr.set([8, 6, 0, 0, 0], 8)
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  return new Blob([sig, chunk('IHDR', ihdr), chunk('IDAT', zipped), chunk('IEND', new Uint8Array())])
}

async function put(name: string, body: Blob | string): Promise<void> {
  const res = await fetch(`${RECEIVER}${name}`, { method: 'POST', body })
  if (!res.ok) throw new Error(`the receiver answered ${res.status} for ${name}`)
}

/**
 * Records every case, or only those named in `only` (the others' pictures are kept as they are);
 * `cases.json` always lists them all.
 */
export async function run(only?: string[]): Promise<string> {
  for (const c of CANVAS_PIXEL_CASES) {
    if (only && !only.includes(c.name)) continue
    const sources: Record<string, HTMLCanvasElement> = {}
    for (const [id, img] of Object.entries(c.images ?? {})) {
      const s = document.createElement('canvas')
      s.width = img.width
      s.height = img.height
      const sg = s.getContext('2d')!
      sg.putImageData(pixels(img), 0, 0)
      sources[id] = s
      await put(`${c.name}.${id}.png`, await png(img.width, img.height, sg.getImageData(0, 0, img.width, img.height).data))
    }
    const canvas = document.createElement('canvas')
    canvas.width = c.width
    canvas.height = c.height
    const g = canvas.getContext('2d')!
    const ctx = g as unknown as Record<string, unknown>
    for (const [name, ...args] of c.ops) {
      if (name === 'set') ctx[args[0] as string] = args[1]
      else if (name === 'width') canvas.width = args[0] as number
      else if (name === 'height') canvas.height = args[0] as number
      else if (name === 'drawImage') g.drawImage(sources[args[0] as string], ...(args.slice(1) as [number, number, number, number]))
      else (ctx[name] as (...a: unknown[]) => void).apply(g, args)
    }
    await put(`${c.name}.png`, await png(canvas.width, canvas.height, g.getImageData(0, 0, canvas.width, canvas.height).data))
  }
  const chrome = /Chrome\/[\d.]+/.exec(navigator.userAgent)?.[0] ?? navigator.userAgent
  const os = /\(([^)]*)\)/.exec(navigator.userAgent)?.[1] ?? ''
  const lines = CANVAS_PIXEL_CASES.map((c) => JSON.stringify(c))
  await put('cases.json', `{\n"chrome": ${JSON.stringify(chrome)},\n"os": ${JSON.stringify(os)},\n"cases": [\n${lines.join(',\n')}\n]\n}\n`)
  return `${only?.length ?? CANVAS_PIXEL_CASES.length} pictures from ${chrome}`
}
