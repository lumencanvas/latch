/**
 * D5 (AUDIT_2026-07-23): executors run every frame, and assigning a Tone Param's `.value`
 * cancels and reschedules its automation each time. Nodes write params through `setParam`
 * (registry/audio/shared.ts), which only writes on a change. This guard keeps new nodes to it.
 */
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(__dirname, '../../..')
const DIRS = ['src/renderer/registry', ...['nodes', 'shared', 'executors'].map((d) => `packages/engine-ts/src/${d}`)].map((d) => join(ROOT, d))
const PARAMS = 'gain|volume|frequency|Q|detune|pan|wet|feedback|delayTime|threshold|ratio|attack|release|knee|playbackRate|width|depth|octaves|harmonicity|modulationIndex|portamento'
const DIRECT = new RegExp(`\\.(${PARAMS})\\.value\\s*=(?!=)`)

function nodeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return nodeFiles(p)
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [p] : []
  })
}

describe('audio params are written only on a change (D5)', () => {
  it('no node assigns a Tone param .value directly; setParam does', () => {
    const offenders: string[] = []
    for (const f of DIRS.flatMap(nodeFiles)) {
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return
        if (DIRECT.test(line)) offenders.push(`${f.slice(ROOT.length + 1)}:${i + 1}: ${line.trim()}`)
      })
    }
    expect(offenders).toEqual([])
  })
})
