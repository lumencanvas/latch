/**
 * latch.design/llms-full.txt, the whole reference for language models: `docs/LLM_REFERENCE.md`
 * itself, so the repository holds it once. The web app's only: nobody asks a desktop app for it.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

const SERVED = 'llms-full.txt'

export function llmReference(root: string): Plugin {
  const read = () => readFileSync(resolve(root, 'docs/LLM_REFERENCE.md'), 'utf8')
  return {
    name: 'latch:llm-reference',
    configureServer(server) {
      server.middlewares.use(`/${SERVED}`, (_, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.end(read())
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: SERVED, source: read() })
    },
  }
}
