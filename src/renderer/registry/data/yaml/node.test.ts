import { describe, it, expect, beforeAll } from 'vitest'
import spec from '@latch/engine-ts/nodes/data/yaml'
import { loadFormat } from '@/services/data/formats'
import { runFrames } from '../../../../../tests/helpers/testNode'

beforeAll(() => loadFormat('yaml'))

describe('yaml (YAML)', () => {
  it('reads YAML into data and writes data as YAML', async () => {
    const [read] = await runFrames(spec, [{ controls: { text: 'cues:\n  - go\n  - hold' } }], 'y1')
    expect(read.get('data')).toEqual({ cues: ['go', 'hold'] })
    const [write] = await runFrames(spec, [{ inputs: { data: { speed: 2 } } }], 'y2')
    expect(write.get('text')).toBe('speed: 2\n')
  })
})
