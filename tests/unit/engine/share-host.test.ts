import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ asks: [] as unknown[] }))
vi.mock('@/services/share/pictures', () => ({
  sharePicture: (...a: unknown[]) => (h.asks.push(a), null),
  sharedPicture: (...a: unknown[]) => (h.asks.push(a), { picture: null, error: null }),
}))

import { ShareHost } from '@/engine/hybrid/host/share'

beforeEach(() => { h.asks = [] })

describe("the Rust core's share host", () => {
  it("lets go when Rust gives no name: wasm-bindgen's None is undefined", () => {
    const host = new ShareHost()
    host.share('o', undefined, false, null)
    host.receive('i', undefined, false)
    expect(h.asks).toEqual([['o', null, null], ['i', null]])
  })
})
