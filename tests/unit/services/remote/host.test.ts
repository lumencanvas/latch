/** A phone and the computer, over a relay anyone can use and which loses things. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { initializeNodeRegistry } from '@/registry'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import { usePresetsStore } from '@/stores/presets'
import { getOverrides } from '@/engine/overrides'
import { RemoteHost, type RemotePhone } from '@/services/remote/host'
import { RemoteClient, type PhoneState } from '@/services/remote/phone'
import { joinSeal, newHalf, newSecret, roomOf } from '@/services/remote/keys'
import type { FromComputer, FromPhone } from '@/services/remote/protocol'
import { fakeRelay, type FakeRelay } from './fakeRelay'

let flows: ReturnType<typeof useFlowsStore>
let flow: string
let relay: FakeRelay
let secret: Uint8Array<ArrayBuffer>
let host: RemoteHost
let phones: RemotePhone[]
let open: boolean
const played = vi.fn()
const clients: RemoteClient[] = []

const add = (type: string, data: Record<string, unknown> = {}) => flows.addNode(type, { x: 0, y: 0 }, data)!.id
const data = (id: string) => flows.activeFlow!.nodes.find((n) => n.id === id)!.data as Record<string, unknown>
const settle = (check: () => void, timeout = 4000) => vi.waitFor(check, { timeout, interval: 10 })

/** A phone, and what it has been told: each tile's values as they'd show. */
async function phone(name = 'iPhone', token: { value?: string } = {}, link = secret) {
  const states: PhoneState[] = []
  const told: FromComputer[] = []
  const values = new Map<string, Record<string, unknown>>()
  const client = new RemoteClient({
    secret: link, relay: relay.connect(), name, askEvery: 60,
    token: { get: () => token.value, set: (t) => { token.value = t } },
    changed: (s) => states.push(s),
    take: (m) => {
      told.push(m)
      if (m.t === 'node') values.set(m.node.id, { ...m.node.data })
      if (m.t === 'value') values.get(m.node)![m.control] = m.value
    },
  })
  clients.push(client)
  await client.start()
  return {
    client, states, told, values, token,
    at: () => states.at(-1)?.at,
    send: (m: FromPhone, key: string | null = null) => client.put(key, m),
    set: (node: string, v: Record<string, unknown>, key: string | null = null) => client.put(key, { t: 'set', flow, node, values: v }),
  }
}
async function joined(name?: string, token?: { value?: string }) {
  const p = await phone(name, token)
  await settle(() => expect(phones.some((q) => q.state === 'asking') || p.at() === 'in').toBe(true))
  host.allowAll()
  await settle(() => expect(p.told.some((m) => m.t === 'panel')).toBe(true))
  return p
}

beforeEach(async () => {
  localStorage.clear()
  setActivePinia(createPinia())
  initializeNodeRegistry()
  flows = useFlowsStore()
  flow = flows.createFlow('Show').id
  relay = fakeRelay()
  secret = newSecret()
  phones = []
  open = false
  played.mockReset()
  host = new RemoteHost({
    secret, relay: relay.connect(), open: () => open, play: played, changed: (p) => { phones = p },
    clock: (hz, tick) => { const t = setInterval(tick, 1000 / hz); return () => clearInterval(t) },
  })
  await host.start()
})
afterEach(async () => {
  for (const c of clients.splice(0)) c.stop()
  await host.stop()
  vi.restoreAllMocks()
})

describe('joining', () => {
  it('shows the same code on both, and tells the phone nothing of the flow until it is let in', async () => {
    const slider = add('slider', { value: 0.25 })
    const p = await phone('iPhone')
    await settle(() => expect(phones).toHaveLength(1))
    await settle(() => expect(p.at()).toBe('waiting'))
    expect(phones[0]).toMatchObject({ name: 'iPhone', state: 'asking' })
    expect(p.states.at(-1)).toEqual({ at: 'waiting', code: phones[0].code })
    expect(phones[0].code).toMatch(/^\d{4}$/)
    await new Promise((r) => setTimeout(r, 200))
    expect(p.told).toEqual([])
    p.client['pipe']!.put(null, { t: 'set', flow, node: slider, values: { value: 1 } }) // tries anyway
    p.client['pipe']!.put(null, { t: 'play', on: true })
    await new Promise((r) => setTimeout(r, 100))
    expect(data(slider).value).toBe(0.25)
    expect(played).not.toHaveBeenCalled()

    host.allow(phones[0].id)
    await settle(() => expect(p.values.get(slider)).toEqual({ label: 'Slider', value: 0.25 }))
    expect(p.at()).toBe('in')
  })

  it('says no, puts one out, and tells every phone when the remote is turned off', async () => {
    const a = await phone('A')
    await settle(() => expect(a.at()).toBe('waiting'))
    host.remove(phones[0].id)
    await settle(() => expect(a.at()).toBe('out'))
    expect(phones).toEqual([])
    const b = await joined('B')
    await host.stop()
    await settle(() => expect(b.at()).toBe('out'))
  })

  it('lets phones straight in when told to, and one that was in, without asking', async () => {
    const token = {}
    const first = await joined('iPhone', token)
    first.client.stop() // the page was reloaded
    const again = await phone('iPhone', token)
    await settle(() => expect(again.at()).toBe('in'))
    expect(again.states.map((s) => s.at)).not.toContain('waiting')
    expect(phones).toHaveLength(1)
    const twin = await phone('iPhone', token) // its tab, duplicated: one of them has it, and the other knows
    await settle(() => expect([again.at(), twin.at()]).toEqual(['out', 'in']))
    const guess = await phone('Guess', { value: '0'.repeat(32) })
    await settle(() => expect(guess.at()).toBe('waiting'))
    open = true
    const friend = await phone('Friend')
    await settle(() => expect(friend.at()).toBe('in'))
  })

  it("needs the link, and isn't fooled by another key under a phone's id, or by junk", async () => {
    const stranger = await phone('Stranger', {}, newSecret())
    await new Promise((r) => setTimeout(r, 150))
    expect(phones).toEqual([])
    expect(stranger.at()).toBe('joining')
    const room = await roomOf(secret)
    const join = await joinSeal(secret)
    const line = relay.connect()
    for (const junk of [new Uint8Array(4), await join.seal(null), await join.seal({ id: '../x', key: 'k' }), await join.seal({ id: 'aaaaaaaaaa', key: 'not a key', name: 5 })]) {
      line.send(`${room}/ask`, junk)
    }
    const p = await phone('<img src=x>')
    await settle(() => expect(p.at()).toBe('waiting'))
    expect(phones.map((q) => q.name)).toEqual(['img srcx'])
    const { code, id } = phones[0]
    line.send(`${room}/ask`, await join.seal({ id, key: (await newHalf()).publicKey, name: 'Impostor' }))
    line.send(`${room}/up/${id}`, new Uint8Array(40))
    await new Promise((r) => setTimeout(r, 100))
    expect(phones).toEqual([{ id, code, name: 'img srcx', state: 'asking' }])
  })

  it('puts nothing readable on the relay', async () => {
    const token: { value?: string } = {}
    const slider = add('slider', { value: 0.25, label: 'Fog machine' })
    const p = await joined('Kitchen phone', token)
    p.set(slider, { value: 0.5 }, 'slider')
    await settle(() => expect(data(slider).value).toBe(0.5))
    await settle(() => expect(relay.seen.length).toBeGreaterThan(5))
    const all = relay.seen.map((m) => m.address + new TextDecoder('latin1').decode(m.bytes)).join('\n')
    for (const said of ['Fog', 'slider', 'Kitchen', 'Show', token.value!]) expect(all).not.toContain(said)
  })
})

describe('playing the panel', () => {
  it("writes a phone's changes, shows them to other phones, and doesn't send them back to it", async () => {
    const slider = add('slider', { value: 0 })
    const a = await joined('A')
    const b = await joined('B')
    a.told.length = 0
    for (let i = 1; i <= 10; i++) {
      a.set(slider, { value: i / 10 }, 'slider')
      await new Promise((r) => setTimeout(r, 15))
    }
    await settle(() => expect(data(slider).value).toBe(1))
    await settle(() => expect(b.values.get(slider)!.value).toBe(1))
    await new Promise((r) => setTimeout(r, 150))
    expect(a.told.filter((m) => m.t === 'value')).toEqual([])
    flows.updateNodeData(slider, { value: 0.42 }) // moved here
    await settle(() => expect([a, b].map((p) => p.values.get(slider)!.value)).toEqual([0.42, 0.42]))
  })

  it('puts a phone right when what it set was changed or refused, or crossed a change from here', async () => {
    const slider = add('slider', { value: 0.5 })
    const p = await joined()
    p.set(slider, { value: 40 })
    await settle(() => expect(p.values.get(slider)!.value).toBe(1))
    p.set(slider, { value: 'loud' })
    await settle(() => expect(p.told.filter((m) => m.t === 'value')).toHaveLength(2))
    expect(p.values.get(slider)!.value).toBe(1)
    flows.updateNodeData(slider, { value: 0.9 })
    await settle(() => expect(p.values.get(slider)!.value).toBe(0.9))
    p.set(slider, { value: 0.2 }) // sent before 0.9 got there, for all the computer knows
    await settle(() => expect(p.values.get(slider)!.value).toBe(0.2))
    expect(data(slider).value).toBe(0.2)
  })

  it('holds each press until a frame has seen it, when they all arrive at once', async () => {
    const trigger = add('trigger', { value: false })
    const runtime = useRuntimeStore()
    runtime.start()
    const p = await joined()
    const seen: unknown[] = []
    const frames = setInterval(() => {
      const v = data(trigger).value
      if (seen.at(-1) !== v) seen.push(v)
      runtime.incrementFrameCount()
    }, 20)
    relay.way = (a) => (a.includes('/up/') ? [200] : [0])
    for (const value of [true, false, true, false]) p.set(trigger, { value })
    await settle(() => expect(seen).toEqual([false, true, false, true, false]))
    clearInterval(frames)
  })

  it('lets go when the phone leaves or is put out', async () => {
    const trigger = add('trigger', { value: false })
    const keys = add('keyboard')
    const p = await joined()
    const hold = async () => {
      p.set(trigger, { value: true })
      p.set(keys, { note: 64, velocity: 90, gate: true, noteOn: true })
      await settle(() => expect([data(trigger).value, data(keys).gate]).toEqual([true, true]))
    }
    await hold()
    await p.client.leave()
    await settle(() => expect([data(trigger).value, data(keys).gate, data(keys).noteOn]).toEqual([false, false, false]))
    expect(phones[0].state).toBe('away')
    p.client.wake()
    await settle(() => expect(phones[0].state).toBe('in'))
    await hold()
    host.remove(phones[0].id)
    await settle(() => expect([data(trigger).value, data(keys).gate]).toEqual([false, false]))
  })

  it("lets go when the phone is just gone, and picks up where it was when it's back", async () => {
    const trigger = add('trigger', { value: false })
    const slider = add('slider', { value: 0.1 })
    const p = await joined()
    p.set(trigger, { value: true })
    await settle(() => expect(data(trigger).value).toBe(true))
    let out = true
    relay.way = () => (out ? [] : [0])
    await settle(() => expect(phones[0].state).toBe('away'), 12_000)
    await settle(() => expect(data(trigger).value).toBe(false))
    flows.updateNodeData(slider, { value: 0.8 })
    out = false
    await settle(() => expect(p.at()).toBe('in'), 6000)
    await settle(() => expect(p.values.get(slider)!.value).toBe(0.8), 6000)
    expect(phones.map((q) => q.state)).toEqual(['in'])
  }, 30_000)

  it('follows the flow that is open, and takes nothing meant for another', async () => {
    const slider = add('slider', { value: 0.5 })
    const p = await joined()
    const first = flow
    const second = flows.createFlow('Next')
    flows.setActiveFlow(second.id)
    const knob = add('knob', { value: 0.3 })
    await settle(() => expect(p.values.has(knob)).toBe(true))
    await settle(() => expect(p.told.filter((m) => m.t === 'panel').at(-1)).toMatchObject({ panel: { flow: second.id, name: 'Next', nodes: [knob] } }))
    p.set(slider, { value: 1 }) // still showing the first
    await new Promise((r) => setTimeout(r, 120))
    expect(flows.flows.find((f) => f.id === first)!.nodes[0].data!.value).toBe(0.5)
    p.send({ t: 'play', on: true })
    await settle(() => expect(played).toHaveBeenCalledWith(true))
  })

  it('arrives whole over a relay that loses a third of everything', async () => {
    const sliders = Array.from({ length: 12 }, (_, i) => add('slider', { value: i / 100 }))
    const trigger = add('trigger', { value: false })
    let seed = 11
    relay.way = () => ((seed = (seed * 48271) % 2147483647) % 3 === 0 ? [] : [seed % 25])
    const p = await joined()
    let presses = 0
    flows.$onAction(({ name, args }) => {
      if (name === 'updateNodeData' && args[0] === trigger && (args[1] as { value: unknown }).value === true) presses++
    })
    for (let i = 0; i < 6; i++) {
      p.set(trigger, { value: true })
      p.set(trigger, { value: false })
      for (const s of sliders) p.set(s, { value: i / 5 }, s)
      await new Promise((r) => setTimeout(r, 20))
    }
    await settle(() => {
      expect(presses).toBe(6)
      expect(data(trigger).value).toBe(false)
      expect(sliders.map((s) => data(s).value)).toEqual(sliders.map(() => 1))
    }, 15_000)
  }, 30_000)

  it('recalls scenes and morphs between them; a morph left half way stays where it was', async () => {
    const slider = add('slider', { value: 0 })
    const presets = usePresetsStore()
    const a = presets.saveScene('Low')!
    flows.updateNodeData(slider, { value: 1 })
    const b = presets.saveScene('High')!
    const p = await joined()
    const panel = p.told.filter((m) => m.t === 'panel').at(-1)
    expect(panel).toMatchObject({ panel: { scenes: [{ id: a.id, name: 'Low' }, { id: b.id, name: 'High' }] } })
    expect(JSON.stringify(panel)).not.toContain('"values"')
    p.send({ t: 'scene', flow, id: a.id })
    await settle(() => expect(data(slider).value).toBe(0))
    p.send({ t: 'morph', flow, a: a.id, b: b.id, amount: 5 }) // not an amount
    p.send({ t: 'morph', flow, a: a.id, b: b.id, amount: 0.25 }, 'morph')
    await settle(() => expect(getOverrides(slider)?.get('value')).toBe(0.25))
    expect(data(slider).value).toBe(0) // live only, until it's let go
    await p.client.leave()
    await settle(() => expect(data(slider).value).toBe(0.25))
    expect(getOverrides(slider)?.get('value')).toBeUndefined()
  })

  it('shows what outputs give, and whether the flow plays', async () => {
    const monitor = add('monitor')
    const runtime = useRuntimeStore()
    const p = await joined()
    runtime.start()
    runtime.updateNodeMetrics(monitor, { outputValues: { display: 'x'.repeat(1000), value: NaN, _texture: {} } } as never)
    await settle(() => expect(p.told.filter((m) => m.t === 'live').at(-1)).toEqual({ t: 'live', node: monitor, values: { display: 'x'.repeat(300), value: 'NaN' } }))
    expect(p.told.filter((m) => m.t === 'playing').at(-1)).toMatchObject({ on: true })
  })
})
