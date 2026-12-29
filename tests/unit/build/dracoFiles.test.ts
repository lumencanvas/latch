import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { noUnusedDracoFiles } from '../../../scripts/dracoFiles'

const LOADER = 'node_modules/three/examples/jsm/loaders/DRACOLoader.js'

describe('noUnusedDracoFiles', () => {
  const run = noUnusedDracoFiles().transform as unknown as (code: string, id: string) => { code: string } | undefined

  it("takes out every decoder three's loader names, and nothing else", () => {
    const code = readFileSync(LOADER, 'utf8')
    expect(code.match(/import\.meta\.url/g)).toHaveLength(5)
    const { code: out } = run(code, `/repo/${LOADER}`)!
    expect(out).not.toContain('import.meta.url')
    expect(out).toContain('class DRACOLoader extends Loader')
  })

  it('leaves other modules alone', () => {
    expect(run("new URL( '../libs/draco/a.js', import.meta.url ).toString()", '/repo/other.js')).toBeUndefined()
  })
})
