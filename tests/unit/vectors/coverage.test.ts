/**
 * How much of what LATCH ships runs natively (docs/agents/plans/RUST_REMAINING_2026-12-15.md §1):
 * each shipped flow's node types (`flowSnippets`, by `data.nodeType`) against
 * `native/ported.json`. Prints the flows that run fully native, the node types that block the
 * most flows, and which ports would complete the most, greedily. Only runs with LATCH_COVERAGE=1:
 *
 *   LATCH_COVERAGE=1 npx vitest run tests/unit/vectors/coverage.test.ts
 */
import { describe, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { flowSnippets } from '@/data/flow-snippets'

const ported = (): Set<string> => new Set(JSON.parse(fs.readFileSync(path.resolve('native/ported.json'), 'utf8')) as string[])
/** Flows whose node types are all ported that don't replay yet, and why. */
const waiting = (): Record<string, string> => (JSON.parse(fs.readFileSync(path.resolve('native/flows-waiting.json'), 'utf8')) as { flows: Record<string, string> }).flows

describe.skipIf(!process.env.LATCH_COVERAGE)('native coverage of the shipped flows', () => {
  it('prints it', () => {
    const native = ported()
    const missing = flowSnippets.map((s) => ({
      id: s.id,
      types: [...new Set(s.nodes.map((n) => String((n.data as { nodeType?: unknown } | undefined)?.nodeType ?? n.type)))],
    })).map((f) => ({ ...f, missing: new Set(f.types.filter((t) => !native.has(t))) }))

    const held = waiting()
    const allPorted = missing.filter((f) => f.types.length && f.missing.size === 0).map((f) => f.id)
    const full = allPorted.filter((id) => !Object.hasOwn(held, `gallery-${id}`))
    const waits = allPorted.filter((id) => Object.hasOwn(held, `gallery-${id}`))
    const blockers = new Map<string, number>()
    for (const f of missing) for (const t of f.missing) blockers.set(t, (blockers.get(t) ?? 0) + 1)

    // Greedy: each step, the port that completes the most flows (ties: the one in most flows).
    const have = new Set<string>()
    const done = (extra: Set<string>) => missing.filter((f) => f.missing.size && [...f.missing].every((t) => extra.has(t))).length
    const order: string[] = []
    for (let step = 0; step < 25; step++) {
      const base = done(have)
      let best = ''
      let gain = 0
      let reach = 0
      for (const t of blockers.keys()) {
        if (have.has(t)) continue
        const g = done(new Set([...have, t])) - base
        const r = blockers.get(t)!
        if (g > gain || (g === gain && r > reach)) [best, gain, reach] = [t, g, r]
      }
      if (!best) break
      have.add(best)
      order.push(`${best} +${gain}`)
    }

    console.log(
      [
        `${native.size} node types native; ${full.length} of ${flowSnippets.length} shipped flows fully native: ${full.join(' ')}`,
        `all their nodes ported but waiting (native/flows-waiting.json): ${waits.map((id) => `${id} (${held[`gallery-${id}`]})`).join('; ') || 'none'}`,
        `blocking: ${[...blockers].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([t, n]) => `${t} ${n}`).join(', ')}`,
        `ports in order of flows completed: ${order.join(', ')}`,
        `short of one or two ports: ${missing.filter((f) => f.missing.size && f.missing.size <= 2).map((f) => `${f.id} (${[...f.missing].join(', ')})`).join('; ')}`,
      ].join('\n'),
    )
  })
})
