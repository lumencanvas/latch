import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { noUsageReports, REPORTING, withoutReports } from '../../../scripts/noUsageReports'

describe('MediaPipe reports nothing', () => {
  it.each(REPORTING)('%s as installed names no address of Google\'s once built', (name) => {
    const file = `node_modules/${name}/${name.split('-')[1]}_bundle.mjs`
    const { transform } = noUsageReports() as { transform: (code: string, id: string) => { code: string } | undefined }
    const built = transform(readFileSync(file, 'utf8'), `/latch/${file}?v=1`)!.code
    expect(built).not.toMatch(/https?:\/\/[\w.]*google/)
    expect(built).toContain('url:"data:,"')
  })

  // Vite builds a worker without the page's plugins, and MediaPipe runs in one.
  it.each(['vite.config.ts', 'electron.vite.config.ts'])('%s builds its workers without them too', async (file) => {
    const config = (await import(/* @vite-ignore */ `../../../${file}`)).default
    const { worker } = config.renderer ?? config
    expect(worker.plugins().map((p: { name: string }) => p.name)).toContain('latch:no-usage-reports')
  })

  it('stops the build when the address has moved', () => {
    expect(() => withoutReports('url:"https://elsewhere"', 'x')).toThrow('usage reports')
  })
})
