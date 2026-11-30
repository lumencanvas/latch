import { describe, it, expect, vi } from 'vitest'
import type * as THREE from 'three'
import { createAsyncReader } from '@/services/visual/readback'

/** 1.2: reading small targets back without stalling the frame (PBO + fence). */

function fakeGL2(signaled: { now: boolean }) {
  const fence = { id: 'fence' }
  return {
    PIXEL_PACK_BUFFER: 1, STREAM_READ: 2, RGBA: 3, UNSIGNED_BYTE: 4, SYNC_GPU_COMMANDS_COMPLETE: 5,
    TIMEOUT_EXPIRED: 6, WAIT_FAILED: 7, ALREADY_SIGNALED: 8,
    createBuffer: vi.fn(() => ({})), bindBuffer: vi.fn(), bufferData: vi.fn(), deleteBuffer: vi.fn(),
    readPixels: vi.fn(), flush: vi.fn(),
    fenceSync: vi.fn(() => fence), deleteSync: vi.fn(),
    clientWaitSync: vi.fn(() => (signaled.now ? 8 : 6)),
    getBufferSubData: vi.fn((_t: number, _o: number, out: Uint8Array) => out.fill(200)),
  }
}

function fakeRenderer(gl: object) {
  return {
    getContext: () => gl,
    getRenderTarget: vi.fn(() => null),
    setRenderTarget: vi.fn(),
    readRenderTargetPixels: vi.fn((_t: unknown, _x: number, _y: number, _w: number, _h: number, out: Uint8Array) => out.fill(9)),
  } as unknown as THREE.WebGLRenderer
}

const target = {} as THREE.WebGLRenderTarget

describe('async read-back', () => {
  it('reads into a pixel-pack buffer and returns the bytes once the fence signals', () => {
    const signaled = { now: false }
    const gl = fakeGL2(signaled)
    const r = createAsyncReader(fakeRenderer(gl), 2, 2)
    r.read(target)
    expect(gl.readPixels).toHaveBeenCalledWith(0, 0, 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, 0)
    expect(r.poll()).toBeNull() // GPU not done yet: no stall, just nothing new
    r.read(target)
    expect(gl.readPixels).toHaveBeenCalledTimes(1) // one read in flight
    signaled.now = true
    const data = r.poll()!
    expect(data).toHaveLength(16)
    expect(data[0]).toBe(200)
    expect(r.poll()).toBeNull() // each result once
    r.read(target)
    expect(gl.readPixels).toHaveBeenCalledTimes(2)
  })

  it('frees its buffer and any pending fence', () => {
    const gl = fakeGL2({ now: false })
    const r = createAsyncReader(fakeRenderer(gl), 1, 1)
    r.read(target)
    r.dispose()
    expect(gl.deleteSync).toHaveBeenCalled()
    expect(gl.deleteBuffer).toHaveBeenCalled()
  })

  it('falls back to a synchronous read without WebGL2', () => {
    const renderer = fakeRenderer({})
    const r = createAsyncReader(renderer, 1, 1)
    r.read(target)
    expect(Array.from(r.poll()!)).toEqual([9, 9, 9, 9])
  })
})
