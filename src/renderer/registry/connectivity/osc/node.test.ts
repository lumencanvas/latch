import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import spec from '@latch/engine-ts/nodes/connectivity/osc'
import { encodeOSCMessage, decodeOSCMessage, decodeOSCPacket, disposeConnectivityNode } from '@latch/engine-ts/shared/connectivity/shared'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { installFakeNet } from '../../../../../tests/helpers/fakeNet'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

/** A string as OSC pads it. */
const str = (s: string) => {
  const b = Array.from(new TextEncoder().encode(s))
  return [...b, ...new Array<number>(Math.ceil((b.length + 1) / 4) * 4 - b.length).fill(0)]
}
const int = (n: number) => {
  const b = new Uint8Array(4)
  new DataView(b.buffer).setInt32(0, n)
  return Array.from(b)
}
const bytes = (...parts: number[][]) => new Uint8Array(parts.flat())
const bundle = (...elements: Uint8Array[]) =>
  bytes(str('#bundle'), [0, 0, 0, 0, 0, 0, 0, 1], ...elements.map((e) => [...int(e.length), ...e]))

describe('decoding OSC', () => {
  it('reads back what the node sends', () => {
    expect(decodeOSCMessage(encodeOSCMessage('/a', [1, 0.5, 'hi', true, false]))).toEqual({
      address: '/a',
      args: [1, 0.5, 'hi', true, false],
    })
  })

  it("drops what it can't read instead of scanning past the end (each of these hung the tab)", () => {
    const unreadable = [
      bytes(), // empty
      bytes([0x2f, 0x61]), // no NUL after the address
      bytes(str('/a'), [0x2c, 0x73]), // no NUL after the type tags
      bytes(str('/a'), str(',s'), [0x68, 0x69]), // a string cut short
      bytes(str('/a'), str(',i'), [0, 0]), // an int cut short
      bytes(str('/a'), str(',b'), int(8), [1, 2]), // a blob cut short
      bytes(str('/a'), str(',b'), int(-1)), // a blob of negative size
    ]
    for (const data of unreadable) expect(decodeOSCMessage(data)).toBeNull()
  })

  it('reads a message with no type tags (older OSC) as having no arguments', () => {
    expect(decodeOSCMessage(bytes(str('/ping')))).toEqual({ address: '/ping', args: [] })
    expect(decodeOSCMessage(bytes(str('/old'), int(5)))).toEqual({ address: '/old', args: [] })
  })

  it('reads every standard type, so nothing after a blob or a double is misread', () => {
    const double = new Uint8Array(8)
    new DataView(double.buffer).setFloat64(0, 0.1)
    const data = bytes(
      str('/t'),
      str(',bdhtcrmNIS[i]s'),
      int(3), [1, 2, 3, 0], // b
      Array.from(double), // d
      int(1), int(2), // h
      int(2), [0x80, 0, 0, 0], // t
      int(0x41), // c
      [1, 2, 3, 4], // r
      [0, 0x90, 60, 100], // m
      str('sym'), // S
      int(7), // [ i ]
      str('end') // s
    )
    expect(decodeOSCMessage(data)).toEqual({
      address: '/t',
      args: [[1, 2, 3], 0.1, 2 ** 32 + 2, 2.5, 'A', [1, 2, 3, 4], [0, 0x90, 60, 100], null, true, 'sym', [7], 'end'],
    })
  })

  it("stops at a type it doesn't know, keeping what came before", () => {
    expect(decodeOSCMessage(bytes(str('/u'), str(',iXi'), int(1), int(2)))).toEqual({ address: '/u', args: [1] })
  })

  it('unpacks bundles, nested ones too, in order', () => {
    const a = encodeOSCMessage('/a', [1])
    const b = encodeOSCMessage('/b', [2])
    const packet = bytes(Array.from(bundle(a, bundle(b))), int(999), [1, 2]) // then an element cut short
    expect(decodeOSCPacket(packet)).toEqual([
      { address: '/a', args: [1] },
      { address: '/b', args: [2] },
    ])
    expect(decodeOSCPacket(a)).toEqual([{ address: '/a', args: [1] }])
    expect(decodeOSCPacket(bytes([0x2f]))).toEqual([])
  })

  it('reads an element of a bundle as its own bytes, not the next element', () => {
    const short = bytes(str('/s'), str(',i')) // an int with no data
    expect(decodeOSCPacket(bundle(short, encodeOSCMessage('/n', [9])))).toEqual([{ address: '/n', args: [9] }])
  })

  it('unpacks bundles eight deep, and no deeper', () => {
    let packet = encodeOSCMessage('/deep', [])
    for (let i = 0; i < 8; i++) packet = bundle(packet)
    expect(decodeOSCPacket(packet)).toEqual([{ address: '/deep', args: [] }])
    expect(decodeOSCPacket(bundle(packet))).toEqual([])
  })
})

describe('encoding OSC', () => {
  it('sends an integer past int32 as a float instead of wrapping it', () => {
    const sent = encodeOSCMessage('/n', [2147483648, -2147483648, 2147483647, -2147483649])
    expect(decodeOSCMessage(sent)!.args).toEqual([2147483648, -2147483648, 2147483647, -2147483648])
    expect(Array.from(sent.subarray(4, 12))).toEqual(str(',fiif'))
  })
})

// The node's own socket on the shared scripted network (tests/helpers/fakeNet.ts), so these runs
// record with their traffic and the native port replays them too.
const fake = installFakeNet()
const controls = { host: 'h', port: 1, address: '/x', connect: true }
const frame = async (net: NetEvent[] = [], inputs: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => {
  await fake.apply(net)
  return (await runFrames(spec, [{ inputs, controls: { ...controls, ...more } }], 'osc')).at(-1)!
}
const sends = () => fake.history().filter((c) => c[0] === 'socketSend')

describe('the OSC node', () => {
  beforeEach(() => {
    resetNodeState()
    disposeConnectivityNode('osc')
    fake.reset()
    vi.stubGlobal('WebSocket', fake.WebSocket)
  })
  afterEach(() => {
    disposeConnectivityNode('osc')
    fake.reset()
    vi.unstubAllGlobals()
  })

  it('skips text frames, and reads binary ones', async () => {
    await frame()
    await frame([{ sockOpen: 0 }])
    // Text can't be scripted (recordings keep bytes): handed to the socket's handler directly.
    const text = fake.openedSocket(0)!.onmessage as unknown as (e: { data: unknown }) => void
    text({ data: 'hello' })
    text({ data: '8' })
    expect((await frame()).get('received')).toBe(false)
    const out = await frame([{ sockMessage: 0, bytes: Array.from(encodeOSCMessage('/v', [3])) }])
    expect([out.get('received'), out.get('address'), out.get('value')]).toEqual([true, '/v', 3])
  })

  it('gives each message of a bundle', async () => {
    await frame([], {}, { deliver: 'every' })
    const packet = bundle(encodeOSCMessage('/a', [1]), encodeOSCMessage('/b', [2]))
    const seen: unknown[] = []
    for (let f = 0; f < 4; f++) {
      const net: NetEvent[] = f === 0 ? [{ sockOpen: 0 }, { sockMessage: 0, bytes: Array.from(packet) }] : []
      const out = await frame(net, {}, { deliver: 'every' })
      if (out.get('received')) seen.push(out.get('address'))
    }
    expect(seen).toEqual(['/a', '/b'])
  })

  it("doesn't send null (it went out every frame), and a value after it goes out", async () => {
    await frame()
    await frame([{ sockOpen: 0 }])
    await frame([], { send: 1 })
    await frame([], { send: 1 })
    expect(sends()).toHaveLength(1)
    for (let f = 0; f < 5; f++) await frame([], { send: null })
    expect(sends()).toHaveLength(1)
    await frame([], { send: 1 })
    expect(sends()).toHaveLength(2)
  })
})
