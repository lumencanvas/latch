/**
 * Who a CLASP Video Receive watches. The relay keeps every sender's presence, and a sender never
 * took its own back, so Stop and Play again listed two: Receive picked the first, the one that was
 * gone, and stayed black. A sender now takes its name off as it stops, and a receiver with no
 * picture moves to a sender that announces itself (one whose tab was closed can't say it left).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  /** What each client sent, as [session, address, value], and 'close'. */
  sent: [] as unknown[][],
  heard: new Map<string, (value: unknown, address: string) => void>(),
}))

vi.mock('@clasp-to/core', () => {
  let sessions = 0
  class ClaspBuilder {
    constructor(public url: string) {}
    name() { return this }
    reconnect() { return this }
    token() { return this }
    async connect() {
      const session = `s${sessions++}`
      const c = {
        connected: true,
        session,
        close: () => { c.connected = false; h.sent.push([session, 'close']) },
        onDisconnect: () => {},
        onError: () => {},
        on: (pattern: string, heard: (value: unknown, address: string) => void) => {
          h.heard.set(pattern, heard)
          return () => h.heard.delete(pattern)
        },
        set: (address: string, value: unknown) => { h.sent.push([session, address, value]) },
        emit: () => {},
        stream: () => {},
      }
      return c
    }
  }
  return { ClaspBuilder, Clasp: class {} }
})
vi.mock('@/stores/connections', () => ({ useConnectionsStore: () => ({ connections: [] }) }))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({
  getThreeShaderRenderer: () => ({ drawable: (_: unknown, c: unknown) => c, createTexture: () => ({ dispose() {} }), updateTexture() {} }),
}))

import * as THREE from 'three'
import { collectedLifecycles } from '@/engine/nodeState'
import connectionNode from '@latch/engine-ts/nodes/clasp/clasp-connection'
import receiveNode from '@latch/engine-ts/nodes/clasp/clasp-video-receive'
import sendNode from '@latch/engine-ts/nodes/clasp/clasp-video-send'
import type { ExecutionContext } from '@/engine/ExecutionEngine'

const stop = () => { for (const l of collectedLifecycles()) if (l.label === 'clasp') l.disposeAll() }
const context = (nodeId: string, inputs: Record<string, unknown>, controls: Record<string, unknown>) => ({
  nodeId,
  inputs: new Map(Object.entries(inputs)),
  controls: new Map(Object.entries({ connectionId: 'c1', ...controls })),
  definition: { controls: [] } as unknown as ExecutionContext['definition'],
  deltaTime: 0,
  totalTime: 0,
  frameCount: 0,
} as ExecutionContext)
const connect = () => connectionNode.executor!(context('conn', {}, { url: 'ws://x' }))
const receive = (inputs: Record<string, unknown> = {}) => receiveNode.executor!(context('receive', inputs, {}))

const PRESENCE = '/video/relay/default/presence/'
const announce = (peer: string, value: unknown = { isBroadcaster: true }) => h.heard.get(`${PRESENCE}*`)!(value, PRESENCE + peer)
/** Whose stream is subscribed. */
const watched = () => [...h.heard.keys()].filter((p) => p.includes('/stream/')).map((p) => p.split('/').pop())

/** Hands over a decoded picture. */
let picture: () => void

beforeEach(() => {
  stop()
  h.sent.length = 0
  h.heard.clear()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {}, putImageData() {} } as unknown as RenderingContext)
  vi.stubGlobal('VideoFrame', class { close() {} })
  vi.stubGlobal('VideoEncoder', class {
    state = 'configured'
    encodeQueueSize = 0
    configure() {}
    close() { this.state = 'closed' }
    encode() {}
    static async isConfigSupported() { return { supported: true } }
  })
  vi.stubGlobal('VideoDecoder', class {
    state = 'configured'
    constructor(init: { output: (frame: unknown) => void }) {
      picture = () => init.output({ displayWidth: 2, displayHeight: 2, close() {} })
    }
    close() { this.state = 'closed' }
  })
})

afterEach(() => {
  stop()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('CLASP Video Send', () => {
  it('takes its presence off the relay as it stops, before it closes', async () => {
    await connect()
    await sendNode.executor!(context('send', { texture: new THREE.CanvasTexture(document.createElement('canvas')) }, { autoStart: true }))
    const [session, address, value] = h.sent[0]
    expect(address).toBe(PRESENCE + session)
    expect(value).toMatchObject({ isBroadcaster: true })

    stop()
    expect(h.sent.filter((s) => s[0] === session).slice(1)).toEqual([[session, address, null], [session, 'close']])
  })

  const SESSION = '664ff059-bdb8-460a-b490-0afa45e65350'
  it.each([
    ['none', '', '/video/relay/hall/stream/s', '/video/relay/hall/presence/s'],
    ['a name of its own', '/video/relay/lobby/stream/stage', '/video/relay/lobby/stream/stage', '/video/relay/lobby/presence/stage'],
    ['one it made and once kept', `/video/relay/hall/stream/${SESSION}`, `/video/relay/hall/stream/${SESSION}`, `/video/relay/hall/presence/${SESSION}`],
    ['one it made for another room', `/video/relay/lobby/stream/${SESSION}`, '/video/relay/hall/stream/s', '/video/relay/hall/presence/s'],
    ['one outside any room', '/my/stream', '/my/stream', '/video/relay/hall/presence/s'],
  ])('goes by the name its stream has, and keeps no address it made (Stream Address: %s)', async (_, streamAddress, address, presence) => {
    await connect()
    const texture = new THREE.CanvasTexture(document.createElement('canvas'))
    const out = await sendNode.executor!(context('send', { texture }, { autoStart: true, room: 'hall', streamAddress }))
    // `s` for the session it was given.
    const session = h.sent[0][0] as string
    const plain = (sent: unknown) => String(sent).replace(new RegExp(`/${session}$`), '/s')
    expect(plain(out.get('address'))).toBe(address)
    expect(plain(h.sent[0][1])).toBe(presence)
    expect(out.has('_controlUpdates')).toBe(false)
  })
})

describe('CLASP Video Receive', () => {
  it('leaves a sender that gives no picture for one that announces itself', async () => {
    await connect()
    await receive()
    announce('live')
    announce('gone')
    await receive()
    expect(watched()).toEqual(['gone'])

    announce('live')
    await receive()
    expect(watched()).toEqual(['live'])
  })

  it('stays with the sender it has a picture from', async () => {
    await connect()
    await receive()
    announce('a')
    await receive()
    picture()
    announce('b')
    await receive()
    expect(watched()).toEqual(['a'])

    announce('a', null)
    await receive()
    expect(watched()).toEqual(['b'])
  })

  it('watches a chosen peer whoever announces', async () => {
    await connect()
    await receive({ peerId: 'mine' })
    announce('other')
    await receive({ peerId: 'mine' })
    expect(watched()).toEqual(['mine'])
  })
})
