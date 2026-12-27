import { describe, it, expect } from 'vitest'
import { existsSync, globSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { slugOf } from '@/utils/nodeDocs'

/**
 * The docs' links, on GitHub and at latch.design/docs alike (docs/.vitepress/config.ts keeps
 * GitHub's anchors): each names a file that's there, and a heading in it.
 */
const ROOT = resolve(__dirname, '../../..')
const read = (file: string) => readFileSync(file, 'utf8').replace(/^(```+)[\s\S]*?^\1\s*$/gm, '')
const text = (heading: string) => heading.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '')

function anchors(file: string): Set<string> {
  const seen = new Map<string, number>()
  return new Set([...read(file).matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) => {
    const slug = slugOf(text(heading))
    const n = seen.get(slug) ?? 0
    seen.set(slug, n + 1)
    return n ? `${slug}-${n}` : slug
  }))
}

const files = globSync('docs/**/*.md', { cwd: ROOT }).filter((f) => !/^docs.agents|LLM_REFERENCE/.test(f)).sort()

describe('docs links', () => {
  it.each(files)('%s', (file) => {
    const broken = [...read(resolve(ROOT, file)).replace(/`[^`\n]*`/g, '').matchAll(/\]\(([^)\s]+)\)/g)]
      .map(([, href]) => href)
      .filter((href) => !/^[a-z]+:/i.test(href))
      .filter((href) => {
        const [path, hash] = href.split('#')
        const target = path ? resolve(ROOT, dirname(file), path) : resolve(ROOT, file)
        return !existsSync(target) || (!!hash && target.endsWith('.md') && !anchors(target).has(hash))
      })
    expect(broken).toEqual([])
  })
})
