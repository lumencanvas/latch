import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Runtime code from CDNs (MediaPipe, ONNX Runtime, FFmpeg, kokoro-js and its ONNX Runtime, EmulatorJS)
// is fetched, checked by SHA-256 and run from blob: URLs (decision 30), so the packaged CSP lists no
// CDN as a script source: on desktop anything unpinned fails instead of running.
describe('Electron CSP and the pinned runtime code', () => {
  const root = resolve(__dirname, '../../..')
  const protocol = readFileSync(resolve(root, 'src/main/protocol.ts'), 'utf8')
  const scriptSrc = protocol.match(/"script-src [^"]*"/)![0]

  it('runs downloaded runtime code from blob: only, never straight from jsDelivr', () => {
    expect(scriptSrc).toContain('blob:')
    expect(scriptSrc).not.toContain('cdn.jsdelivr.net')
    expect(protocol).not.toMatch(/https:\/\/cdn\.jsdelivr\.net[ "]/)
  })

  it('lists no CDN as a script or style source: EmulatorJS is pinned too', () => {
    expect(scriptSrc.match(/https?:[^\s"]*/g)).toBeNull()
    const styleSrc = protocol.match(/"style-src [^"]*"/)![0]
    expect(styleSrc).not.toContain('emulatorjs')
  })
})
