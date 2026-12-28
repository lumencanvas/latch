import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { llmReference } from '../../../scripts/llmReference'

const ROOT = resolve(__dirname, '../../..')

describe('/llms-full.txt', () => {
  it('is docs/LLM_REFERENCE.md in the web build, where README.md and /llms.txt send people', () => {
    const emitFile = vi.fn()
    ;(llmReference(ROOT).generateBundle as (this: unknown) => void).call({ emitFile })
    expect(emitFile).toHaveBeenCalledExactlyOnceWith({
      type: 'asset',
      fileName: 'llms-full.txt',
      source: readFileSync(resolve(ROOT, 'docs/LLM_REFERENCE.md'), 'utf8'),
    })
  })
})
