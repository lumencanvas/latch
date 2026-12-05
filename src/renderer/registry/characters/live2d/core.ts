/**
 * Live2D Cubism Core: Live2D's own runtime for `.moc3` models, which their Web Framework draws
 * with. It isn't open source; its licence calls the file "Redistributable Code", and LATCH serves
 * it with the app (`public/vendor/live2d/core/`: Core 5.1.0, from Live2D's CDN on 2026-12-05) rather than
 * loading it from Live2D at run time, where it is served unversioned and uncached. Loaded on first
 * use, as a classic script: it defines the global `Live2DCubismCore`.
 */

export const CORE_URL = '/vendor/live2d/core/live2dcubismcore.min.js'

interface CoreGlobal {
  Version: { csmGetVersion(): number }
}

const READY_TIMEOUT_MS = 10_000

function core(): CoreGlobal | undefined {
  return (globalThis as { Live2DCubismCore?: CoreGlobal }).Live2DCubismCore
}

/** Core's version as Live2D writes it: 0x06000001 is "6.0.1". */
export function coreVersionText(v: number): string {
  return `${(v >>> 24) & 0xff}.${(v >>> 16) & 0xff}.${v & 0xffff}`
}

/** Core's version once its runtime has started, else null. */
export function readyVersion(): number | null {
  const c = core()
  if (!c) return null
  try {
    const v = c.Version.csmGetVersion()
    return typeof v === 'number' && v > 0 ? v : null
  } catch {
    return null // its runtime starts after the script has run
  }
}

function addScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = src
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => {
      s.remove()
      reject(new Error(`${src} didn't load`))
    }
    document.head.appendChild(s)
  })
}

/** Load Core and wait for its runtime; resolves to its version. */
export async function loadCore(
  opts: { src?: string; wait?: (ms: number) => Promise<void>; timeoutMs?: number } = {}
): Promise<number> {
  const wait = opts.wait ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)))
  if (!core()) await addScript(opts.src ?? CORE_URL)
  if (!core()) throw new Error('Live2D Cubism Core loaded but defined nothing')
  const timeout = opts.timeoutMs ?? READY_TIMEOUT_MS
  for (let waited = 0; ; waited += 16) {
    const v = readyVersion()
    if (v !== null) return v
    if (waited >= timeout) throw new Error("Live2D Cubism Core didn't start")
    await wait(16)
  }
}
