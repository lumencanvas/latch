import { describe, it, expect, vi, afterEach } from 'vitest'

// A stand-in FFmpeg whose load finishes when the test says so.
const made: Array<{ terminated: boolean; execs: number }> = []
/** The fake FFmpeg's file system, and what it deleted. */
const fs = new Map<string, Uint8Array>()
const deleted: string[] = []
const execArgs: string[][] = []
const loads: Array<() => void> = []
vi.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: class {
    state = { terminated: false, execs: 0 }
    constructor() { made.push(this.state) }
    on() {}
    load() { return new Promise<void>((resolve) => loads.push(resolve)) }
    terminate() { this.state.terminated = true }
    async exec(args: string[]) { this.state.execs++; execArgs.push(args); return 0 }
    async writeFile(name: string, data: Uint8Array) { fs.set(name, data) }
    async readFile(name: string) { return fs.get(name) ?? new Uint8Array() }
    async deleteFile(name: string) { deleted.push(name); fs.delete(name) }
    async listDir() { return [{ name: '.', isDir: true }, { name: 'tmp', isDir: true }, ...[...fs.keys()].map((name) => ({ name, isDir: false }))] }
  },
}))

import { __setCoreFetchForTest, engineStatus, isPinnedCore, runJob, sha256Base64, toBytes, useEngine } from '@/services/media/ffmpeg'

afterEach(() => __setCoreFetchForTest(null))

describe('ffmpeg service', () => {
  it('copies byte inputs, so FFmpeg transferring them never empties the original', async () => {
    const original = new Uint8Array([1, 2, 3, 4])
    const copy = await toBytes(original.subarray(1, 3))
    expect(Array.from(copy)).toEqual([2, 3])
    expect(copy.buffer).not.toBe(original.buffer)
    const ab = new Uint8Array([9]).buffer
    expect((await toBytes(ab)).buffer).not.toBe(ab)
  })

  it('runs only the pinned core files: a captive portal page, a cut-off or a changed file is refused', async () => {
    expect(await sha256Base64(new TextEncoder().encode('abc'))).toBe('ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=')
    expect(await isPinnedCore(new TextEncoder().encode('<!doctype html><html>captive portal</html>'), 'ffmpeg-core.js')).toBe(false)
    expect(await isPinnedCore(new Uint8Array(111804), 'ffmpeg-core.js')).toBe(false) // right size, other bytes
    expect(await isPinnedCore(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), 'ffmpeg-core.wasm')).toBe(false)
  })

  it('a job cancelled while FFmpeg loads never runs, and that FFmpeg is stopped, not leaked', async () => {
    __setCoreFetchForTest(async () => 'blob:core')
    useEngine('node-1')
    const first = runJob(async () => [], ['-version'], null)
    const firstResult = first.result.then(() => 'ran', (e: Error) => e.message)
    await vi.waitFor(() => expect(loads.length).toBe(1))
    first.cancel() // Stop during the first download
    loads[0]()
    expect(await firstResult).toBe('cancelled')
    expect(made[0]).toEqual({ terminated: true, execs: 0 })

    const second = runJob(async () => [], ['-version'], null)
    await vi.waitFor(() => expect(loads.length).toBe(2))
    loads[1]()
    expect((await second.result).exitCode).toBe(0)
    expect(made[1]).toEqual({ terminated: false, execs: 1 })
    expect(made).toHaveLength(2)
    expect(engineStatus().state).toBe('ready') // a dropped load is not an error
  })

  it('reads every output matching a pattern in name order, and deletes them', async () => {
    __setCoreFetchForTest(async () => 'blob:core')
    useEngine('node-1')
    // The FFmpeg from the test before is loaded; the job "writes" three frames out of order.
    const job = runJob(async () => {
      fs.set('f00002.png', new Uint8Array([2]))
      fs.set('f00001.png', new Uint8Array([1]))
      fs.set('f00010.png', new Uint8Array([10]))
      fs.set('notes.txt', new Uint8Array([0]))
      return [{ name: 'in.mp4', data: new Uint8Array([9]) }]
    }, ['-i', 'in.mp4', 'f%05d.png'], /^f\d{5}\.png$/)
    const r = await job.result
    expect(r.files?.map((f) => [f.name, f.data[0]])).toEqual([['f00001.png', 1], ['f00002.png', 2], ['f00010.png', 10]])
    expect(r.data).toBe(null)
    expect([...fs.keys()]).toEqual(['notes.txt'])
    expect(deleted).toEqual(expect.arrayContaining(['in.mp4', 'f00001.png', 'f00002.png', 'f00010.png']))

    // Arguments from the inputs, when they decide (a sequence's format).
    const fromFiles = runJob(async () => [{ name: 'f000001.jpg', data: new Uint8Array([1]) }], (files) => ['-i', files[0].name], null)
    await fromFiles.result
    expect(execArgs.at(-1)).toEqual(['-i', 'f000001.jpg'])

    fs.clear()
    const none = runJob(async () => [], ['-i', 'x'], /^f\d{5}\.png$/)
    await expect(none.result).rejects.toThrow('FFmpeg made no output')
  })
})
