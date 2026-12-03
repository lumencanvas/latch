import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * A node's connection is dialled only when the adapter can take a connect. While it is reconnecting
 * on its own, a dial is refused, and each refusal showed as an error for the whole outage.
 */
const h = vi.hoisted(() => ({
  adapter: { protocol: 'mqtt', status: 'reconnecting', canConnect: () => false, onStatusChange() {}, subscribe() {}, unsubscribe() {}, onMessage() {}, publish() {} },
  connect: vi.fn(() => Promise.resolve()),
}))
vi.mock('@/stores/connections', () => ({
  useConnectionsStore: () => ({ getAdapter: () => h.adapter, connect: h.connect }),
}))

import { resolveConnectionHandle } from '@/engine/connection'

describe('resolveConnectionHandle dialling', () => {
  beforeEach(() => {
    h.connect.mockClear()
    vi.useFakeTimers()
    vi.setSystemTime(Date.now() + 60_000) // past any earlier dial's throttle
  })

  it('leaves a reconnecting connection to its own reconnect', () => {
    h.adapter.status = 'reconnecting'
    h.adapter.canConnect = () => false
    resolveConnectionHandle(() => 'm1', { protocol: 'mqtt' })
    expect(h.connect).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('dials one that can take a connect (after an error, or never connected)', () => {
    h.adapter.status = 'error'
    h.adapter.canConnect = () => true
    resolveConnectionHandle(() => 'm2', { protocol: 'mqtt' })
    expect(h.connect).toHaveBeenCalledWith('m2')
    vi.useRealTimers()
  })
})
