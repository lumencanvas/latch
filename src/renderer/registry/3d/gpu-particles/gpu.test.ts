import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// It runs the kernels on a fake WebGPU device, which a native host doesn't have (it runs the CPU
// path, as the app does without WebGPU): the stories' runs are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

/** A fake WebGPU device: enough of the API for ParticleKernel, counting what it's asked to do. */
function fakeDevice(o: { pipelineFails?: boolean; bindFails?: boolean } = {}) {
  let loseIt: () => void = () => {}
  const scopes: string[] = []
  const buffers: Array<{ destroy: ReturnType<typeof vi.fn> }> = []
  const dev = {
    lost: new Promise<void>((r) => { loseIt = r }),
    modules: 0,
    scopes,
    buffers,
    lose: () => loseIt(),
    createShaderModule: () => { dev.modules++; return { getCompilationInfo: async () => ({ messages: [] }) } },
    createComputePipelineAsync: async () => {
      if (o.pipelineFails) throw new Error('pipeline: too many workgroup storage bytes')
      return { getBindGroupLayout: () => ({}) }
    },
    createBuffer: () => {
      const b = { destroy: vi.fn(), mapAsync: () => new Promise(() => {}), getMappedRange: () => new ArrayBuffer(0), unmap: vi.fn() }
      buffers.push(b)
      return b
    },
    createBindGroup: () => { if (o.bindFails) dev.pendingError = { message: 'bind group: binding 1 not in layout' }; return {} },
    pendingError: null as null | { message: string },
    pushErrorScope: (k: string) => { scopes.push(k) },
    popErrorScope: async () => { scopes.pop(); const e = dev.pendingError; dev.pendingError = null; return e },
    createCommandEncoder: () => ({
      beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} }),
      copyBufferToBuffer() {},
      finish: () => ({}),
    }),
    queue: { writeBuffer() {}, submit() {} },
  }
  return dev
}

/** A navigator.gpu whose adapter hands out a new fake device each time. */
function withGpu(devices: ReturnType<typeof fakeDevice>[]) {
  Object.defineProperty(navigator, 'gpu', {
    configurable: true,
    value: { requestAdapter: async () => ({ requestDevice: async () => { const d = fakeDevice(); devices.push(d); return d } }) },
  })
}

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('GPUBufferUsage', { STORAGE: 1, COPY_DST: 2, COPY_SRC: 4, UNIFORM: 8, MAP_READ: 16 })
  vi.stubGlobal('GPUMapMode', { READ: 1 })
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete (navigator as { gpu?: unknown }).gpu
})

describe('ParticleKernel on a WebGPU device', () => {
  it('frees all five of its buffers on dispose', async () => {
    const { ParticleKernel } = await import('@latch/engine-ts/services/gpu/compute')
    const dev = fakeDevice()
    const k = await ParticleKernel.create(dev as never, 'p = p;', 64, new Float32Array(64 * 8))
    expect(dev.buffers).toHaveLength(5)
    k.dispose()
    for (const b of dev.buffers) expect(b.destroy).toHaveBeenCalledTimes(1)
  })

  it("a failed pipeline is the node's error, and leaves no error scope open on the shared device", async () => {
    const { ParticleKernel } = await import('@latch/engine-ts/services/gpu/compute')
    const dev = fakeDevice({ pipelineFails: true })
    await expect(ParticleKernel.create(dev as never, 'p = p;', 64, new Float32Array(64 * 8))).rejects.toThrow(/too many workgroup/)
    expect(dev.scopes).toEqual([])
  })

  it('a body that breaks the bind group fails at build (buffers freed), not on every frame', async () => {
    const { ParticleKernel } = await import('@latch/engine-ts/services/gpu/compute')
    const dev = fakeDevice({ bindFails: true })
    await expect(ParticleKernel.create(dev as never, '} } fn x() { {', 64, new Float32Array(64 * 8))).rejects.toThrow(/binding 1/)
    for (const b of dev.buffers) expect(b.destroy).toHaveBeenCalled()
    expect(dev.scopes).toEqual([])
  })
})

describe('GPU Particles after the device is lost', () => {
  it("doesn't rebuild a custom kernel the GPU was reset under, until it's edited or Reset", async () => {
    const devices: ReturnType<typeof fakeDevice>[] = []
    withGpu(devices)
    const { default: spec } = await import('@latch/engine-ts/nodes/3d/gpu-particles')
    const { runNode, resetNodeState } = await import('../../../../../tests/helpers/testNode')
    const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) }
    const run = (code: string, inputs: Record<string, unknown> = {}) => runNode(spec, { nodeId: 'gl', inputs, controls: { kernel: 'custom', code, count: 64 } })

    await run('loop {}')
    await settle()
    expect(devices).toHaveLength(1)
    devices[0].lose()
    await settle()
    const out = await run('loop {}')
    await settle()
    expect(String(out.get('status'))).toMatch(/GPU was reset while this kernel ran/)
    expect(devices).toHaveLength(1) // not built again on a new device
    await run('loop {}')
    await settle()
    expect(devices).toHaveLength(1)

    await run('p = p;') // edited: built again
    await settle()
    expect(devices).toHaveLength(2)
    resetNodeState()
  })

  it('Reset tries the same kernel again', async () => {
    const devices: ReturnType<typeof fakeDevice>[] = []
    withGpu(devices)
    const { default: spec } = await import('@latch/engine-ts/nodes/3d/gpu-particles')
    const { runNode, resetNodeState } = await import('../../../../../tests/helpers/testNode')
    const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) }
    const controls = { kernel: 'custom', code: 'loop {}', count: 64 }
    await runNode(spec, { nodeId: 'gr', inputs: {}, controls })
    await settle()
    devices[0].lose()
    await settle()
    await runNode(spec, { nodeId: 'gr', inputs: {}, controls })
    await settle()
    expect(devices).toHaveLength(1)
    await runNode(spec, { nodeId: 'gr', inputs: { reset: true }, controls })
    await settle()
    expect(devices).toHaveLength(2)
    resetNodeState()
  })
})
