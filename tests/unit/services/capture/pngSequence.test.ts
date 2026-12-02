import { describe, it, expect } from 'vitest'
import { unzipSync } from 'fflate'
import { createPngSequence } from '@/services/capture/pngSequence'

const canvas = {} as HTMLCanvasElement
const png = (n: number) => async () => new Blob([new Uint8Array(n)], { type: 'image/png' })
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('PNG sequence', () => {
  it('zips numbered frames, skipping one while the last still encodes', async () => {
    const seq = createPngSequence({ toBlob: png(10) })
    seq.addFrame(canvas)
    seq.addFrame(canvas) // still encoding the first
    await tick()
    seq.addFrame(canvas)
    const zip = await seq.stop()
    expect(Object.keys(unzipSync(new Uint8Array(await zip!.arrayBuffer())))).toEqual(['frame-00001.png', 'frame-00002.png'])
    expect([seq.frames, seq.skipped]).toEqual([2, 1])
  })

  it('writes into a picked folder instead, and stops itself at the memory cap', async () => {
    const written: string[] = []
    const dir = { getFileHandle: async (name: string) => ({ createWritable: async () => ({ write: async () => { written.push(name) }, close: async () => {} }) }) }
    const toFolder = createPngSequence({ dir, toBlob: png(10) })
    toFolder.addFrame(canvas)
    await tick()
    expect(await toFolder.stop()).toBeNull()
    expect(written).toEqual(['frame-00001.png'])

    const capped = createPngSequence({ toBlob: png(600), maxBytes: 1000 })
    capped.addFrame(canvas)
    await tick()
    capped.addFrame(canvas)
    await tick()
    expect(capped.error).toMatch(/reached 1 GB/)
    capped.addFrame(canvas)
    expect(capped.frames).toBe(2) // no more after stopping
  })

  it('the streamed zip holds each frame byte for byte, in order', async () => {
    let n = 0
    const seq = createPngSequence({ toBlob: async () => new Blob([new Uint8Array([++n, 2, 3, n * 7])], { type: 'image/png' }) })
    for (let i = 0; i < 3; i++) {
      seq.addFrame(canvas)
      await tick()
    }
    const files = unzipSync(new Uint8Array(await (await seq.stop())!.arrayBuffer()))
    expect(Object.keys(files)).toEqual(['frame-00001.png', 'frame-00002.png', 'frame-00003.png'])
    expect([...files['frame-00003.png']]).toEqual([3, 2, 3, 21])
  })

  it('a frame that fails to read stops the recording but leaves a zip that opens', async () => {
    let n = 0
    const seq = createPngSequence({
      toBlob: async () => {
        n++
        const b = new Blob([new Uint8Array([n])], { type: 'image/png' })
        if (n === 2) Object.defineProperty(b, 'arrayBuffer', { value: () => Promise.reject(new Error('out of memory')) })
        return b
      },
    })
    seq.addFrame(canvas)
    await tick()
    seq.addFrame(canvas)
    await tick()
    expect(seq.error).toMatch(/out of memory/)
    const files = unzipSync(new Uint8Array(await (await seq.stop())!.arrayBuffer()))
    expect(Object.keys(files)).toEqual(['frame-00001.png'])
  })
})
