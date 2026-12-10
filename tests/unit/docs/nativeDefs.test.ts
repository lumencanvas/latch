import { describe, it, expect } from 'vitest'
import { resolve } from 'node:path'
// Components before '@/registry' (circular-init hazard, see nodeRegistry.test.ts).
import '@/registry/components'
import { allNodes } from '@/registry'
import { nodeSpecs } from '@/registry/nodeRegistry'
import type { ControlDefinition } from '@/stores/nodes'
import { encodeValue } from '../../helpers/vectorRecorder'

/**
 * Node definitions as data for the native core (docs/agents/plans/RUST_REWORK_PLAN_2026-12.md
 * §3.3): ids, port types, controls with defaults, ranges and options, and data versions.
 * `native/crates/latch-defs` embeds the file, so definitions stay written once, in TypeScript.
 * A failure here means a definition changed without it: run `npm run docs:native` and commit.
 * One node per line, sorted by id, so a diff shows which nodes changed.
 */
const ROOT = resolve(__dirname, '../../..')

/** The vectors' tagged JSON; a default JSON can't hold (a function, a class instance) is marked. */
function tagged(v: unknown): unknown {
  try {
    return encodeValue(v)
  } catch (e) {
    return { $opaque: (e as Error).message }
  }
}

function control(c: ControlDefinition): Record<string, unknown> {
  const props = (c.props ?? {}) as Record<string, unknown>
  const out: Record<string, unknown> = { id: c.id, type: c.type }
  if (c.default !== undefined) out.default = tagged(c.default)
  for (const k of ['min', 'max', 'step']) if (typeof props[k] === 'number') out[k] = tagged(props[k])
  if (Array.isArray(props.options)) {
    out.options = props.options.map((o: unknown) =>
      tagged(o !== null && typeof o === 'object' && 'value' in o ? (o as { value: unknown }).value : o))
  }
  return out
}

const nodes = [...allNodes]
  .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  .map((d) => {
    const spec = nodeSpecs[d.id]
    return {
      id: d.id,
      category: d.category,
      dataVersion: spec?.version ?? 1,
      ...(spec?.requires?.length ? { requires: spec.requires } : {}),
      inputs: d.inputs.map((p) => ({ id: p.id, type: p.type })),
      outputs: d.outputs.map((p) => ({ id: p.id, type: p.type })),
      controls: d.controls.map(control),
    }
  })

describe('native node definitions (npm run docs:native)', () => {
  it('native/defs/nodes.json', async () => {
    const text = `[\n${nodes.map((n) => JSON.stringify(n)).join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(resolve(ROOT, 'native/defs/nodes.json'))
  })
})
