/**
 * What characters remember: each conversation in characterMemory.vectors.ts through the app's own
 * memory (@hackbuild/memory's wasm), and `<LATCH_VECTORS>/_memory/sessions.json` keeps what each
 * message brought back, for the native player's to match. Only runs with LATCH_VECTORS=<dir>.
 *
 * The embedding model is a made one: a text's vector counts its words, each in a place its letters
 * give. The file has every vector, as its places that aren't 0.
 */
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { model } = vi.hoisted(() => ({ model: { loaded: false, read: new Map<string, Array<[number, number]>>() } }))
vi.mock('@/services/ai/AIInference', () => ({
  aiInference: {
    isModelLoaded: () => model.loaded,
    extractFeatures: async (text: string) => {
      const v = new Array<number>(384).fill(0)
      for (const word of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
        if (word) v[[...word].reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 384, 7)] += 1
      }
      model.read.set(text, v.flatMap((x, i): Array<[number, number]> => (x ? [[i, x]] : [])))
      return v
    },
  },
}))

import { __useTestSinks, forgetMemory, holdMemory, keepExchange, memoryName, recallFor, type MemoryHandle } from '@/services/ai/characterMemory'
import { sessions, type MemoryStep } from '@/services/ai/characterMemory.vectors'
import { VECTOR_FORMAT } from '../../helpers/vectorRecorder'

const dir = process.env.LATCH_VECTORS
const NAME = memoryName('flow', 'node', 'Boxy')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1_766_000_000_000 })
  __useTestSinks(true)
  model.loaded = false
  model.read.clear()
})
afterEach(() => {
  __useTestSinks(false)
  vi.useRealTimers()
})

/** The session through the app's memory; each recall with what it brought back. */
async function record(steps: MemoryStep[]) {
  const out: Array<MemoryStep & { lines?: string[]; sent?: string; note?: string }> = []
  let held: MemoryHandle | null = null
  for (const step of steps) {
    if ('wait' in step) vi.setSystemTime(Date.now() + step.wait * 60_000)
    if ('model' in step) model.loaded = step.model
    if ('again' in step) held = holdMemory(held, '')
    if ('forget' in step) await forgetMemory(NAME, held)
    held = holdMemory(held, NAME)!
    if ('keep' in step) await keepExchange(held, ...step.keep)
    const recall = 'recall' in step ? step.recall : null
    out.push(recall ? { ...step, ...(await recallFor(held, recall.at(-1)!, { previous: recall.at(-2), inView: recall })) } : step)
  }
  return out
}

describe.runIf(dir)('memory vectors', () => {
  it('records what each conversation brings back', async () => {
    const recorded = []
    for (const { name, steps } of sessions) {
      __useTestSinks(true)
      model.loaded = false
      recorded.push({ name, steps: await record(steps) })
    }
    // A session that never brings back three, or nothing, checks less than it looks.
    const found = recorded.flatMap((s) => s.steps.flatMap((x) => (x.lines ? [x.lines.length] : [])))
    expect(new Set(found)).toEqual(new Set([0, 1, 2, 3]))
    fs.mkdirSync(path.join(dir!, '_memory'), { recursive: true })
    fs.writeFileSync(
      path.join(dir!, '_memory/sessions.json'),
      JSON.stringify({ format: VECTOR_FORMAT, start: 1_766_000_000_000, sessions: recorded, vectors: Object.fromEntries(model.read) }, null, 1),
    )
  })
})
